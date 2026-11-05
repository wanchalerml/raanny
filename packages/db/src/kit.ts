import type { D1Database } from "./d1-types";
import { DbInputError, hasRole, requireRole, type Actor } from "./actor";
import { auditStatement } from "./audit";
import { newId } from "./ids";

// R5 FR-R43: the media kit and reviewed scripts. Partners see only what an admin published.

export const KIT_KINDS = ["logo", "screenshot", "broll_vertical", "broll_horizontal", "cover", "guide", "other"] as const;
export const KIT_TYPES = ["image/jpeg", "image/png", "image/svg+xml", "application/pdf", "video/mp4"] as const;
export const MAX_KIT_BYTES = 100 * 1024 * 1024;
export const AUDIENCES = ["online_shop", "freelance", "accounting_office", "new_business"] as const;
export const LENGTHS = ["15s", "60s", "10m"] as const;

const canSee = (actor: Actor) => actor.kind === "partner" ? !!actor.partnerId : hasRole(actor, "reviewer");

export function newKitKey(): { id: string; r2Key: string } {
  const id = newId("ka");
  return { id, r2Key: `kit/${id}` };
}

export async function recordKitAsset(
  db: D1Database,
  actor: Actor,
  input: { id: string; r2Key: string; kind: string; title: string; contentType: string; sizeBytes: number },
  now: number = Date.now(),
): Promise<void> {
  requireRole(actor, "admin");
  if (!(KIT_KINDS as readonly string[]).includes(input.kind)) throw new DbInputError("ชนิดไฟล์ไม่ถูกต้อง");
  if (!(KIT_TYPES as readonly string[]).includes(input.contentType)) throw new DbInputError("รับ JPG, PNG, SVG, PDF, MP4");
  if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 1 || input.sizeBytes > MAX_KIT_BYTES) throw new DbInputError("ไฟล์ต้องไม่เกิน 100 MB");
  const title = input.title.replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, 120);
  if (title.length < 2) throw new DbInputError("ตั้งชื่อไฟล์");
  if (input.r2Key !== `kit/${input.id}`) throw new DbInputError("bad kit key");
  await db.batch([
    db.prepare(`INSERT INTO kit_assets (id, kind, title, r2_key, content_type, size_bytes, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(input.id, input.kind, title, input.r2Key, input.contentType, input.sizeBytes, actor.kind === "staff" ? actor.email : null, now),
    auditStatement(db, actor, "kit.upload", { table: "kit_assets", id: input.id }, { kind: input.kind, size: input.sizeBytes }, now),
  ]);
}

export type KitAsset = { id: string; kind: string; title: string; content_type: string; size_bytes: number; status: string; published_at: number | null };

export async function listKit(db: D1Database, actor: Actor): Promise<KitAsset[]> {
  if (!canSee(actor)) return [];
  const staff = actor.kind === "staff";
  const { results } = await db
    .prepare(`SELECT id, kind, title, content_type, size_bytes, status, published_at FROM kit_assets WHERE ${staff ? "status <> 'archived'" : "status = 'published'"} ORDER BY kind, title LIMIT 500`)
    .all<KitAsset>();
  return results;
}

/** For raanny-api's download: published files for signed-in partners, every file for staff. */
export async function openKitAsset(db: D1Database, actor: Actor, id: string): Promise<{ r2Key: string; contentType: string; title: string } | null> {
  if (!canSee(actor)) return null;
  const row = await db.prepare(`SELECT r2_key, content_type, title, status FROM kit_assets WHERE id = ?`).bind(id).first<{ r2_key: string; content_type: string; title: string; status: string }>();
  if (!row || (actor.kind === "partner" && row.status !== "published")) return null;
  return { r2Key: row.r2_key, contentType: row.content_type, title: row.title };
}

export async function setKitStatus(db: D1Database, actor: Actor, id: string, status: "published" | "archived", now: number = Date.now()): Promise<void> {
  requireRole(actor, "admin");
  const by = actor.kind === "staff" ? actor.email : null;
  await db.batch([
    db.prepare(`UPDATE kit_assets SET status = ?, published_by = CASE WHEN ? = 'published' THEN ? ELSE published_by END, published_at = CASE WHEN ? = 'published' THEN ? ELSE published_at END WHERE id = ?`)
      .bind(status, status, by, status, now, id),
    auditStatement(db, actor, `kit.${status}`, { table: "kit_assets", id }, {}, now),
  ]);
}

// ---------------------------------------------------------------------------------------------------------------
// Scripts
// ---------------------------------------------------------------------------------------------------------------

/**
 * FR-R46 / CLAUDE.md rule 6: what a script must and must not say before it can be published.
 * Every script tells viewers the partner is paid; none promises income or mentions what Bisedd does not do.
 */
export function scriptProblems(body: string): string[] {
  const out: string[] = [];
  if (!/ค่าตอบแทน|paid partnership/i.test(body)) out.push("ต้องบอกว่าผู้แนะนำได้รับค่าตอบแทน");
  if (/รายได้\s*(หลัก|เดือนละ|ต่อเดือน|ต่อวัน|วันละ)|รวยเร็ว|รวยได้|การันตี|รับประกันรายได้|passive\s*income|ได้เงินแน่นอน|ไม่ต้องทำอะไร/i.test(body)) {
    out.push("ห้ามสัญญาหรือชวนเชื่อเรื่องรายได้");
  }
  if (/e-?tax\s*by\s*email/i.test(body)) out.push("ห้ามอ้างฟีเจอร์ที่ Bisedd ยังไม่มี (e-Tax by Email)");
  if (/ชวนเพื่อนมาเป็นพาร์ทเนอร์.*ได้|downline|ดาวน์ไลน์|แม่ทีม/i.test(body)) out.push("ห้ามชวนสมัครพาร์ทเนอร์เพื่อรับผลตอบแทน (ชั้นเดียว)");
  return out;
}

export type Script = { id: string; audience: string; length: string; title: string; body: string; status: string; published_at: number | null; updated_at: number };

export async function listScripts(db: D1Database, actor: Actor, filter: { audience?: string; length?: string } = {}): Promise<Script[]> {
  if (!canSee(actor)) return [];
  const staff = actor.kind === "staff";
  const { results } = await db
    .prepare(
      `SELECT id, audience, length, title, body, status, published_at, updated_at FROM scripts
       WHERE ${staff ? "status <> 'archived'" : "status = 'published'"} AND (?1 IS NULL OR audience = ?1) AND (?2 IS NULL OR length = ?2)
       ORDER BY audience, length, title LIMIT 300`,
    )
    .bind(filter.audience ?? null, filter.length ?? null)
    .all<Script>();
  return results;
}

/** Admin writes or edits a script; an edit goes back to draft until published again. */
export async function saveScript(
  db: D1Database,
  actor: Actor,
  input: { id?: string; audience: string; length: string; title: string; body: string },
  now: number = Date.now(),
): Promise<string> {
  requireRole(actor, "admin");
  if (!(AUDIENCES as readonly string[]).includes(input.audience) || !(LENGTHS as readonly string[]).includes(input.length)) throw new DbInputError("เลือกกลุ่มผู้ชมและความยาว");
  const title = input.title.trim().slice(0, 120);
  const body = input.body.replace(/\r\n/g, "\n").trim().slice(0, 6000);
  if (title.length < 2 || body.length < 20) throw new DbInputError("กรอกชื่อและเนื้อหาสคริปต์");
  const id = input.id || newId("sc");
  await db.batch([
    db
      .prepare(
        `INSERT INTO scripts (id, audience, length, title, body, created_by, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)
         ON CONFLICT (id) DO UPDATE SET audience = ?2, length = ?3, title = ?4, body = ?5, status = 'draft', published_by = NULL, published_at = NULL, updated_at = ?7`,
      )
      .bind(id, input.audience, input.length, title, body, actor.kind === "staff" ? actor.email : null, now),
    auditStatement(db, actor, "script.save", { table: "scripts", id }, { title }, now),
  ]);
  return id;
}

export async function setScriptStatus(db: D1Database, actor: Actor, id: string, status: "published" | "archived", now: number = Date.now()): Promise<void> {
  requireRole(actor, "admin");
  const row = await db.prepare(`SELECT body FROM scripts WHERE id = ?`).bind(id).first<{ body: string }>();
  if (!row) throw new DbInputError("ไม่พบสคริปต์");
  if (status === "published") {
    const problems = scriptProblems(row.body);
    if (problems.length) throw new DbInputError(problems.join(" · "));
  }
  const by = actor.kind === "staff" ? actor.email : null;
  await db.batch([
    db.prepare(`UPDATE scripts SET status = ?, published_by = CASE WHEN ? = 'published' THEN ? ELSE published_by END, published_at = CASE WHEN ? = 'published' THEN ? ELSE published_at END, updated_at = ? WHERE id = ?`)
      .bind(status, status, by, status, now, now, id),
    auditStatement(db, actor, `script.${status}`, { table: "scripts", id }, {}, now),
  ]);
}
