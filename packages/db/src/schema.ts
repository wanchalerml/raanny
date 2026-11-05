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

export type JobsStatus = {
  close: { last_done: string | null; open_days: number };
  reconcile: { day: string; status: string } | null;
  inbox: { pending: number; failed: number };
  payouts: { open_runs: number; price_error: boolean };
};

/** Ops: how the background jobs are doing — days, statuses and counts only (no partner, no amount). */
export async function jobsStatus(db: D1Database): Promise<JobsStatus> {
  const [done, open, rec, inbox, runs] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT max(day) AS d FROM close_days WHERE status = 'done'`),
    db.prepare(`SELECT count(*) AS n FROM close_days WHERE status = 'open'`),
    db.prepare(`SELECT day, status FROM reconcile_runs ORDER BY at DESC LIMIT 1`),
    db.prepare(`SELECT sum(status = 'pending') AS pending, sum(status = 'failed') AS failed FROM inbound_events`),
    db.prepare(`SELECT count(*) AS n, max(price_error IS NOT NULL) AS err FROM payout_batches WHERE status IN ('draft', 'priced', 'approved')`),
  ]);
  const r = rec.results[0];
  return {
    close: { last_done: (done.results[0]?.d as string | null) ?? null, open_days: Number(open.results[0]?.n ?? 0) },
    reconcile: r ? { day: String(r.day), status: String(r.status) } : null,
    inbox: { pending: Number(inbox.results[0]?.pending ?? 0), failed: Number(inbox.results[0]?.failed ?? 0) },
    payouts: { open_runs: Number(runs.results[0]?.n ?? 0), price_error: Number(runs.results[0]?.err ?? 0) === 1 },
  };
}
