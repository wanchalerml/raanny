import type { D1Database } from "./d1-types";
import { DbAuthError, DbInputError, requirePartner, type Actor } from "./actor";
import { auditStatement } from "./audit";
import { generateCode } from "./codes";
import { newId } from "./ids";
import { getSetting } from "./settings";

// FR-R02–R04: onboarding and profile.
export const PARTNER_AGREEMENT_VERSION = "2026-11-draft";
const BLOCKED_NAME = /bisedd|raanny|rrevx|ร้านนี้|บิเสด|แฮชบีเอ็กซ์/i;
const SOCIAL_HOSTS: Record<string, RegExp> = {
  tiktok: /^(www\.)?tiktok\.com$/,
  youtube: /^((www|m)\.)?youtube\.com$|^youtu\.be$/,
  facebook: /^((www|m)\.)?facebook\.com$|^fb\.com$/,
  instagram: /^(www\.)?instagram\.com$/,
  line: /^(line\.me|lin\.ee)$/,
};
export type SocialKey = keyof typeof SOCIAL_HOSTS;
export const SOCIAL_KEYS = Object.keys(SOCIAL_HOSTS) as SocialKey[];

export type PartnerRow = {
  id: string;
  user_id: string;
  type: "individual" | "juristic";
  display_name: string;
  status: "active" | "verified" | "suspended" | "closed";
  agreement_version: string;
  agreed_at: number;
  socials: string;
  created_at: number;
};

/** FR-R04: plain text, 1–40 characters, no control characters, no Bisedd/Raanny/RREVX names. */
export function normalizeDisplayName(input: string): string {
  const name = input.replace(/\s+/g, " ").trim();
  if (!name || [...name].length > 40) throw new DbInputError("ชื่อที่แสดงต้องยาว 1–40 ตัวอักษร");
  if (/[\u0000-\u001f\u007f<>]/.test(name)) throw new DbInputError("ชื่อที่แสดงมีอักขระที่ใช้ไม่ได้");
  if (BLOCKED_NAME.test(name)) throw new DbInputError("ชื่อที่แสดงใช้ชื่อ Bisedd / Raanny / RREVX ไม่ได้");
  return name;
}

/** FR-R04: https URLs on the platform's own domain only. Empty values are dropped. */
export function normalizeSocials(input: Partial<Record<SocialKey, string>>): Partial<Record<SocialKey, string>> {
  const out: Partial<Record<SocialKey, string>> = {};
  for (const key of SOCIAL_KEYS) {
    const raw = input[key]?.trim();
    if (!raw) continue;
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new DbInputError(`ลิงก์ ${key} ไม่ถูกต้อง`);
    }
    if (url.protocol !== "https:" || !SOCIAL_HOSTS[key].test(url.hostname) || url.username || url.password) {
      throw new DbInputError(`ลิงก์ ${key} ต้องเป็น https ของ ${key}`);
    }
    out[key] = url.toString().slice(0, 300);
  }
  return out;
}

export async function getMyPartner(db: D1Database, actor: Actor): Promise<PartnerRow | null> {
  if (actor.kind !== "partner") return null;
  return db.prepare(`SELECT * FROM partners WHERE user_id = ?`).bind(actor.userId).first<PartnerRow>();
}

/** Who may create a profile now (setting `partner_signup`): open, staff_only (email in staff_roles) or closed. */
export async function canSignUp(
  db: D1Database,
  actor: Actor,
  email: string | null,
  now: number = Date.now(),
): Promise<boolean> {
  if (actor.kind !== "partner") return false;
  const mode = (await getSetting<string>(db, actor, "partner_signup", now)) ?? "closed";
  if (mode === "open") return true;
  if (mode !== "staff_only" || !email) return false;
  const row = await db.prepare(`SELECT 1 AS x FROM staff_roles WHERE email = ?`).bind(email.toLowerCase()).first();
  return !!row;
}

/** FR-R02, FR-R03: creates the partner, its first (generated) primary code and the audit row in one batch. */
export async function createPartner(
  db: D1Database,
  actor: Actor,
  input: { type: string; displayName: string; adultConfirmed: boolean; agreementAccepted: boolean; email: string | null },
  now: number = Date.now(),
): Promise<{ partnerId: string; code: string }> {
  if (actor.kind !== "partner") throw new DbAuthError("requires a partner session");
  if (actor.partnerId) throw new DbInputError("มีโปรไฟล์พาร์ทเนอร์อยู่แล้ว");
  if (!(await canSignUp(db, actor, input.email, now))) throw new DbAuthError("ยังไม่เปิดรับสมัครพาร์ทเนอร์");
  if (input.type !== "individual" && input.type !== "juristic") throw new DbInputError("เลือกประเภทพาร์ทเนอร์");
  if (!input.agreementAccepted) throw new DbInputError("ต้องยอมรับเงื่อนไขพาร์ทเนอร์และกติกาคำโฆษณา");
  if (!input.adultConfirmed) throw new DbInputError("ต้องอายุ 20 ปีขึ้นไป");
  const displayName = normalizeDisplayName(input.displayName);
  const partnerId = newId("p");
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateCode();
    const taken = await db.prepare(`SELECT 1 AS x FROM referral_codes WHERE code = ? UNION SELECT 1 FROM reserved_codes WHERE code = ?`)
      .bind(code, code).first();
    if (taken) continue;
    await db.batch([
      db
        .prepare(
          `INSERT INTO partners (id, user_id, type, display_name, agreement_version, agreed_at, adult_confirmed, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        )
        .bind(partnerId, actor.userId, input.type, displayName, PARTNER_AGREEMENT_VERSION, now, now, now),
      db.prepare(`INSERT INTO referral_codes (code, partner_id, is_primary, created_at) VALUES (?, ?, 1, ?)`).bind(code, partnerId, now),
      // M1: joining Raanny = joining the Bisedd programme (program 1), on the agreement accepted here
      db.prepare(`INSERT INTO program_enrollments (partner_id, program_id, status, accepted_terms_version, accepted_at, approved_by, approved_at, created_at, updated_at)
                  VALUES (?, 'bisedd', 'approved', ?, ?, 'signup', ?, ?, ?)`).bind(partnerId, PARTNER_AGREEMENT_VERSION, now, now, now, now),
      auditStatement(db, { ...actor, partnerId }, "partner.create", { table: "partners", id: partnerId },
        { type: input.type, agreement_version: PARTNER_AGREEMENT_VERSION }, now),
    ]);
    return { partnerId, code };
  }
  throw new Error("could not generate a free code");
}

/** FR-R04: display name and social links (type changes need re-verification, R4). */
export async function updateProfile(
  db: D1Database,
  actor: Actor,
  input: { displayName: string; socials: Partial<Record<SocialKey, string>> },
  now: number = Date.now(),
): Promise<void> {
  const partnerId = requirePartner(actor);
  const displayName = normalizeDisplayName(input.displayName);
  const socials = normalizeSocials(input.socials);
  await db.batch([
    db
      .prepare(`UPDATE partners SET display_name = ?, socials = ?, updated_at = ? WHERE id = ?`)
      .bind(displayName, JSON.stringify(socials), now, partnerId),
    auditStatement(db, actor, "partner.profile", { table: "partners", id: partnerId }, { display_name: displayName, socials }, now),
  ]);
}
