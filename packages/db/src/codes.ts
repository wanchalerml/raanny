import type { D1Database } from "./d1-types";
import { DbInputError, requirePartner, type Actor } from "./actor";
import { auditStatement } from "./audit";
import { randomString } from "./ids";

// FR-R11, FR-R12: referral codes.
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no O/0, I/1
const BLOCKED_PARTS = ["BISEDD", "RAANNY", "RREVX", "HASHBX"];
export const CODE_CHANGE_DAYS = 90;

/** Upper case, A–Z 0–9, 4–16 characters; throws DbInputError otherwise. */
export function normalizeCode(input: string): string {
  const code = input.trim().toUpperCase();
  if (!/^[A-Z0-9]{4,16}$/.test(code)) throw new DbInputError("รหัสต้องเป็น A–Z หรือ 0–9 ยาว 4–16 ตัว");
  if (BLOCKED_PARTS.some((w) => code.includes(w))) throw new DbInputError("รหัสนี้ใช้ไม่ได้");
  return code;
}

export function generateCode(): string {
  return randomString(6, CODE_ALPHABET);
}

export type CodeRow = { code: string; is_primary: number; created_at: number };

export async function listMyCodes(db: D1Database, actor: Actor): Promise<CodeRow[]> {
  const partnerId = requirePartner(actor);
  const { results } = await db
    .prepare(`SELECT code, is_primary, created_at FROM referral_codes WHERE partner_id = ? ORDER BY is_primary DESC, created_at DESC`)
    .bind(partnerId)
    .all<CodeRow>();
  return results;
}

/**
 * FR-R12: a partner may choose a new primary code once per 90 days (the first change away from the code
 * generated at signup is always allowed). Old codes keep working and are never released.
 */
export async function setPrimaryCode(db: D1Database, actor: Actor, input: string, now: number = Date.now()): Promise<string> {
  const partnerId = requirePartner(actor);
  const code = normalizeCode(input);
  const [reserved, existing, mine] = await Promise.all([
    db.prepare(`SELECT 1 AS x FROM reserved_codes WHERE code = ?`).bind(code).first(),
    db.prepare(`SELECT partner_id FROM referral_codes WHERE code = ?`).bind(code).first<{ partner_id: string }>(),
    db.prepare(`SELECT code, is_primary, created_at FROM referral_codes WHERE partner_id = ?`).bind(partnerId).all<CodeRow>(),
  ]);
  if (reserved) throw new DbInputError("รหัสนี้ใช้ไม่ได้");
  if (existing && existing.partner_id !== partnerId) throw new DbInputError("รหัสนี้มีคนใช้แล้ว");
  const current = mine.results.find((c) => c.is_primary === 1);
  if (current?.code === code) return code;
  const onlyGenerated = mine.results.length <= 1;
  if (current && !onlyGenerated && current.created_at > now - CODE_CHANGE_DAYS * 86_400_000) {
    throw new DbInputError(`เปลี่ยนรหัสหลักได้ ${CODE_CHANGE_DAYS} วันครั้ง`);
  }
  await db.batch([
    db.prepare(`UPDATE referral_codes SET is_primary = 0 WHERE partner_id = ? AND is_primary = 1`).bind(partnerId),
    existing
      ? db.prepare(`UPDATE referral_codes SET is_primary = 1 WHERE code = ? AND partner_id = ?`).bind(code, partnerId)
      : db.prepare(`INSERT INTO referral_codes (code, partner_id, is_primary, created_at) VALUES (?, ?, 1, ?)`).bind(code, partnerId, now),
    auditStatement(db, actor, "code.primary", { table: "partners", id: partnerId }, { from: current?.code ?? null, to: code }, now),
  ]);
  return code;
}

export type ResolvedCode = { partnerId: string; displayName: string; primaryCode: string; active: boolean };

/** Public lookup (landing page, IC-02). Any code of the partner resolves; suspended/closed → active false. */
export async function resolveCode(db: D1Database, input: string): Promise<ResolvedCode | null> {
  let code: string;
  try {
    code = normalizeCode(input);
  } catch {
    return null;
  }
  const row = await db
    .prepare(
      `SELECT p.id, p.display_name, p.status,
              (SELECT code FROM referral_codes WHERE partner_id = p.id AND is_primary = 1) AS primary_code
       FROM referral_codes c JOIN partners p ON p.id = c.partner_id WHERE c.code = ?`,
    )
    .bind(code)
    .first<{ id: string; display_name: string; status: string; primary_code: string }>();
  if (!row) return null;
  return {
    partnerId: row.id, displayName: row.display_name, primaryCode: row.primary_code,
    active: row.status === "active" || row.status === "verified",
  };
}


