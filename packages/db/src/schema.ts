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
  "0008": [],
  "0009": [],
  "0010": ["programs", "program_enrollments", "program_customers", "conversions", "test_events"],
  "0011": ["conversion_refunds"],
  "0012": ["mcp_clients", "mcp_grants", "mcp_auth_codes", "mcp_tokens"],
};

/** Columns added with ALTER TABLE (a Console run can stop before them while the tables exist). */
export const SCHEMA_COLUMNS: Record<string, [table: string, column: string][]> = {
  "0002": [["oauth_states", "session_kind"]],
  "0005": [["partners", "verified_at"]],
  "0007": [["partners", "suspended_reason"]],
  "0009": [["payout_items", "tax_invoice_no"], ["payout_items", "tax_invoice_date"], ["payout_items", "tax_invoice_file_id"], ["payout_items", "tax_invoice_at"]],
  "0010": [["sales", "program_id"], ["ledger_entries", "program_id"], ["clicks", "program_id"], ["links", "program_id"], ["inbound_events", "program_id"]],
  "0011": [["conversions", "refunded_satang"]],
};

/** Text a rebuilt table's definition must contain (a CHECK that was widened). */
export const SCHEMA_SQL: Record<string, [table: string, text: string][]> = {
  "0009": [["files", "'tax_invoice'"]],
};

/** Columns a migration made optional (NOT NULL dropped by rebuilding the table). */
export const SCHEMA_NULLABLE: Record<string, [table: string, column: string][]> = {
  "0008": [["partner_bank_accounts", "book_file_id"]],
};

export type SchemaStatus = { latest: string | null; missing: string[]; recorded: string | null };

/** latest = the last migration whose tables all exist (and every one before it); recorded = last d1_migrations row. */
export async function schemaStatus(db: D1Database): Promise<SchemaStatus> {
  const { results } = await db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all<{ name: string }>();
  const have = new Set(results.map((r) => r.name));
  const missing: string[] = [];
  let latest: string | null = null;
  const columns = new Map<string, Set<string>>();
  const notNull = new Map<string, Set<string>>();
  for (const t of new Set([...Object.values(SCHEMA_COLUMNS), ...Object.values(SCHEMA_NULLABLE)].flat().map(([table]) => table))) {
    if (!have.has(t)) continue;
    const { results: cols } = await db.prepare(`SELECT name, "notnull" AS nn FROM pragma_table_info(?)`).bind(t).all<{ name: string; nn: number }>();
    columns.set(t, new Set(cols.map((c) => c.name)));
    notNull.set(t, new Set(cols.filter((c) => c.nn === 1).map((c) => c.name)));
  }
  for (const [version, tables] of Object.entries(SCHEMA_TABLES)) {
    const gone = tables.filter((t) => !have.has(t)).map((t) => `${version}:${t}`);
    for (const [table, column] of SCHEMA_COLUMNS[version] ?? []) {
      if (!columns.get(table)?.has(column)) gone.push(`${version}:${table}.${column}`);
    }
    for (const [table, column] of SCHEMA_NULLABLE[version] ?? []) {
      if (!columns.get(table)?.has(column) || notNull.get(table)?.has(column)) gone.push(`${version}:${table}.${column} nullable`);
    }
    for (const [table, text] of SCHEMA_SQL[version] ?? []) {
      const row = await db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`).bind(table).first<{ sql: string }>();
      if (!row?.sql?.includes(text)) gone.push(`${version}:${table} ${text}`);
    }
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
