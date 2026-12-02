import type { D1Database } from "./d1-types";
import { DbInputError, requireRole, type Actor } from "./actor";
import { auditStatement } from "./audit";

// FR-R47: versioned settings. Reading is open to every signed-in actor (the values are not secret).
export const SETTING_KEYS = [
  "attribution_days", "bind_months", "carry_days", "refund_policy", "anomaly_hold", "partner_signup", "count_test_sales",
  // 0009 (brand-06, brand-15)
  "payout_hold_days", "min_payout_satang", "negative_alert_days",
  // 0012 (#mcp-all-raanny): Claude connector on/off
  "mcp_enabled",
] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

/** The value in force at `at` (default now), or undefined when the key has no row yet. */
export async function getSetting<T = unknown>(
  db: D1Database,
  _actor: Actor,
  key: SettingKey,
  at: number = Date.now(),
): Promise<T | undefined> {
  const row = await db
    .prepare(`SELECT value FROM settings WHERE key = ? AND effective_from <= ? ORDER BY effective_from DESC LIMIT 1`)
    .bind(key, at)
    .first<{ value: string }>();
  return row ? (JSON.parse(row.value) as T) : undefined;
}

/** Admin only, never retroactive, audited in the same batch. */
export async function setSetting(
  db: D1Database,
  actor: Actor,
  input: { key: SettingKey; value: unknown; note?: string; effectiveFrom?: number },
  now: number = Date.now(),
): Promise<void> {
  requireRole(actor, "admin");
  if (!SETTING_KEYS.includes(input.key)) throw new DbInputError(`unknown setting ${input.key}`);
  const effectiveFrom = input.effectiveFrom ?? now;
  if (effectiveFrom < now - 60_000) throw new DbInputError("settings cannot be changed retroactively");
  const value = JSON.stringify(input.value ?? null);
  const setBy = actor.kind === "staff" ? actor.email : null;
  await db.batch([
    db
      .prepare(`INSERT INTO settings (key, value, effective_from, set_by, note) VALUES (?, ?, ?, ?, ?)`)
      .bind(input.key, value, effectiveFrom, setBy, input.note ?? null),
    auditStatement(db, actor, "setting.set", { table: "settings", id: input.key },
      { value: input.value ?? null, effective_from: effectiveFrom, note: input.note ?? null }, now),
  ]);
}
