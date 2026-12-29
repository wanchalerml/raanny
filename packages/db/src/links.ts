import type { D1Database } from "./d1-types";
import { DbInputError, requirePartner, type Actor } from "./actor";
import { auditStatement } from "./audit";
import { newId } from "./ids";
import { canUseProgram } from "./programs";

// FR-R13: one link per clip, /p/<code>/<slug>.
export const PLATFORMS = ["tiktok", "youtube", "facebook", "instagram", "line", "other"] as const;
export type Platform = (typeof PLATFORMS)[number];
const MAX_ACTIVE_LINKS = 200;

export function normalizeSlug(input: string): string {
  const slug = input.trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/.test(slug)) {
    throw new DbInputError("ชื่อลิงก์ต้องเป็น a–z, 0–9 หรือ - ยาว 1–32 ตัว ไม่ขึ้นต้นหรือลงท้ายด้วย -");
  }
  return slug;
}

export type LinkRow = {
  id: string;
  slug: string;
  platform: Platform;
  label: string | null;
  created_at: number;
  archived_at: number | null;
  clicks: number;
  unique_clicks: number;
  program_id: string;
};

export async function createLink(
  db: D1Database,
  actor: Actor,
  input: { slug: string; platform: string; label?: string | null; programId?: string },
  now: number = Date.now(),
): Promise<string> {
  const partnerId = requirePartner(actor);
  const programId = input.programId ?? "bisedd";
  // M1 (FR-R70): a link belongs to one program, which the partner must have joined
  if (!(await canUseProgram(db, partnerId, programId))) throw new DbInputError("เข้าร่วมโปรแกรมนี้ก่อนสร้างลิงก์");
  const slug = normalizeSlug(input.slug);
  if (!PLATFORMS.includes(input.platform as Platform)) throw new DbInputError("เลือกแพลตฟอร์ม");
  const label = input.label?.replace(/\s+/g, " ").trim().slice(0, 80) || null;
  const [dup, count] = await Promise.all([
    db.prepare(`SELECT 1 AS x FROM links WHERE partner_id = ? AND slug = ?`).bind(partnerId, slug).first(),
    db.prepare(`SELECT count(*) AS n FROM links WHERE partner_id = ? AND archived_at IS NULL`).bind(partnerId).first<{ n: number }>(),
  ]);
  if (dup) throw new DbInputError("มีลิงก์ชื่อนี้แล้ว");
  if ((count?.n ?? 0) >= MAX_ACTIVE_LINKS) throw new DbInputError(`มีลิงก์ได้ไม่เกิน ${MAX_ACTIVE_LINKS} ลิงก์`);
  const id = newId("l");
  await db.batch([
    db
      .prepare(`INSERT INTO links (id, partner_id, slug, platform, label, created_at, program_id) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, partnerId, slug, input.platform, label, now, programId),
    auditStatement(db, actor, "link.create", { table: "links", id }, { slug, platform: input.platform, program_id: programId }, now),
  ]);
  return id;
}

/** The caller's links with all-time click totals. Never another partner's rows (FR-R54b). */
export async function listMyLinks(db: D1Database, actor: Actor, opts: { includeArchived?: boolean } = {}): Promise<LinkRow[]> {
  const partnerId = requirePartner(actor);
  const { results } = await db
    .prepare(
      `SELECT l.id, l.slug, l.platform, l.label, l.created_at, l.archived_at, l.program_id,
              coalesce(sum(d.clicks), 0) AS clicks, coalesce(sum(d.unique_clicks), 0) AS unique_clicks
       FROM links l LEFT JOIN click_daily d ON d.partner_id = l.partner_id AND d.link_id = l.id
       WHERE l.partner_id = ?1 AND (?2 = 1 OR l.archived_at IS NULL)
       GROUP BY l.id ORDER BY l.created_at DESC`,
    )
    .bind(partnerId, opts.includeArchived ? 1 : 0)
    .all<LinkRow>();
  return results;
}

/** FR-R13: archived links stay in stats and keep resolving. Only the owner can archive. */
export async function archiveLink(db: D1Database, actor: Actor, linkId: string, now: number = Date.now()): Promise<void> {
  const partnerId = requirePartner(actor);
  // the audit row is written only for a link this partner owns (nothing is recorded for ids that are not theirs)
  const own = await db.prepare(`SELECT 1 AS x FROM links WHERE id = ? AND partner_id = ? AND archived_at IS NULL`).bind(linkId, partnerId).first();
  if (!own) throw new DbInputError("ไม่พบลิงก์");
  const [r] = await db.batch([
    db.prepare(`UPDATE links SET archived_at = ? WHERE id = ? AND partner_id = ? AND archived_at IS NULL`).bind(now, linkId, partnerId),
    auditStatement(db, actor, "link.archive", { table: "links", id: linkId }, {}, now),
  ]);
  if (!r.meta.changes) throw new DbInputError("ไม่พบลิงก์");
}

/** Public lookup for /p/<code>/<slug>. */
export async function resolveLink(db: D1Database, partnerId: string, slugInput: string): Promise<{ id: string; platform: Platform; program_id: string } | null> {
  let slug: string;
  try {
    slug = normalizeSlug(slugInput);
  } catch {
    return null;
  }
  return db.prepare(`SELECT id, platform, program_id FROM links WHERE partner_id = ? AND slug = ?`).bind(partnerId, slug)
    .first<{ id: string; platform: Platform; program_id: string }>();
}
