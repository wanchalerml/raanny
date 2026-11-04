import type { D1Database, D1PreparedStatement } from "./d1-types";
import { actorId, requireRole, type Actor } from "./actor";

// FR-R54c: callers put this statement in the same batch() as the change it records.
export function auditStatement(
  db: D1Database,
  actor: Actor,
  action: string,
  target: { table?: string; id?: string },
  detail: unknown,
  at: number,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO audit_log (at, actor_kind, actor_id, action, target_table, target_id, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(at, actor.kind, actorId(actor), action, target.table ?? null, target.id ?? null, JSON.stringify(detail ?? {}));
}

export type AuditRow = {
  id: number;
  at: number;
  actor_kind: string;
  actor_id: string | null;
  action: string;
  target_table: string | null;
  target_id: string | null;
  detail: string;
};

/** Admin only. Newest first. */
export async function listAudit(
  db: D1Database,
  actor: Actor,
  opts: { limit?: number; table?: string; id?: string } = {},
): Promise<AuditRow[]> {
  requireRole(actor, "admin");
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
  const { results } = await db
    .prepare(
      `SELECT * FROM audit_log
       WHERE (?1 IS NULL OR target_table = ?1) AND (?2 IS NULL OR target_id = ?2)
       ORDER BY id DESC LIMIT ?3`,
    )
    .bind(opts.table ?? null, opts.id ?? null, limit)
    .all<AuditRow>();
  return results;
}
