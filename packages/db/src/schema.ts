import type { D1Database } from "./d1-types";

// Ops: which migrations have really been run on this database (tables that exist), so a deploy can be checked from
// outside without a Console (raanny-api /api/healthz). Table names only — no data.
export const SCHEMA_TABLES: Record<string, string[]> = {
  "0001": ["users", "sessions", "oauth_states", "sign_in_events", "staff_roles", "audit_log", "settings", "jobs"],
  "0002": ["partners", "referral_codes", "reserved_codes", "links", "clicks", "click_daily", "rate_limits"],
  "0003": ["inbound_events", "customers", "sales", "refunds", "reconcile_runs"],
  "0004": ["tier_schedules", "commission_runs", "ledger_entries", "close_days"],
  "0005": ["files", "partner_kyc", "partner_bank_accounts"],
  "0006": ["payout_batches", "payout_items"],
  "0007": ["kit_assets", "scripts", "violations"],
};

export type SchemaStatus = { latest: string | null; missing: string[]; recorded: string | null };

/** latest = the last migration whose tables all exist (and every one before it); recorded = last d1_migrations row. */
export async function schemaStatus(db: D1Database): Promise<SchemaStatus> {
  const { results } = await db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all<{ name: string }>();
  const have = new Set(results.map((r) => r.name));
  const missing: string[] = [];
  let latest: string | null = null;
  for (const [version, tables] of Object.entries(SCHEMA_TABLES)) {
    const gone = tables.filter((t) => !have.has(t)).map((t) => `${version}:${t}`);
    missing.push(...gone);
    if (!gone.length && missing.length === 0) latest = version;
  }
  let recorded: string | null = null;
  if (have.has("d1_migrations")) {
    const row = await db.prepare(`SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1`).first<{ name: string }>();
    recorded = row?.name ? row.name.slice(0, 4) : null;
  }
  return { latest, missing, recorded };
}
