import { addDays, closeDay, holdReason, lastCloseDate, scheduleProblems, type Schedule, type Tier } from "@raanny/commission-core";
import type { D1Database, D1PreparedStatement } from "./d1-types";
import { DbAuthError, DbInputError, requirePartner, requireRole, type Actor } from "./actor";
import { auditStatement } from "./audit";
import { newId } from "./ids";
import { getSetting } from "./settings";
import { bkkDate } from "./time";

// R3: the nightly close (docs/SPEC.md FR-R21–R29). The arithmetic is @raanny/commission-core's; this file loads the
// pool, stores the result and keeps every step repeatable.

function requireSystem(actor: Actor): void {
  if (actor.kind !== "system") throw new DbAuthError("requires a system job");
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export type ScheduleRow = { id: string; effective_from: string; schedule: Schedule };

/** FR-R25: the schedule in force on a Bangkok day. */
export async function scheduleFor(db: D1Database, day: string): Promise<ScheduleRow> {
  const row = await db
    .prepare(`SELECT id, effective_from, tiers, min_satang, carry_days FROM tier_schedules WHERE effective_from <= ? ORDER BY effective_from DESC LIMIT 1`)
    .bind(day)
    .first<{ id: string; effective_from: string; tiers: string; min_satang: number; carry_days: number }>();
  if (!row) throw new Error(`no tier schedule in force on ${day}`);
  return {
    id: row.id, effective_from: row.effective_from,
    schedule: { tiers: JSON.parse(row.tiers) as Tier[], minSatang: row.min_satang, carryDays: row.carry_days },
  };
}

/** FR-R25, R47: admin adds a schedule from a future Bangkok day (never today or the past). */
export async function addTierSchedule(
  db: D1Database,
  actor: Actor,
  input: { effectiveFrom: string; schedule: Schedule; note?: string },
  now: number = Date.now(),
): Promise<string> {
  requireRole(actor, "admin");
  if (!DAY_RE.test(input.effectiveFrom) || input.effectiveFrom <= bkkDate(now)) throw new DbInputError("วันเริ่มใช้ต้องเป็นวันพรุ่งนี้หรือหลังจากนั้น");
  const problems = scheduleProblems(input.schedule);
  if (problems.length) throw new DbInputError(problems.join(" · "));
  const id = newId("ts");
  const s = input.schedule;
  await db.batch([
    db
      .prepare(`INSERT INTO tier_schedules (id, effective_from, tiers, min_satang, carry_days, created_by, created_at, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, input.effectiveFrom, JSON.stringify(s.tiers), s.minSatang, s.carryDays, actor.kind === "staff" ? actor.email : null, now, input.note ?? null),
    auditStatement(db, actor, "tier_schedule.add", { table: "tier_schedules", id }, { effective_from: input.effectiveFrom, ...s }, now),
  ]);
  return id;
}

async function countTest(db: D1Database, actor: Actor, now: number): Promise<number> {
  return (await getSetting<boolean>(db, actor, "count_test_sales", now)) === true ? 1 : 0;
}

/**
 * Queues every Bangkok day up to `upTo` that has not been queued yet, oldest first (FR-R29: none is skipped).
 * The first day is the day after the last queued one, or the oldest sale still in a pool.
 */
export async function queueCloseDays(db: D1Database, actor: Actor, upTo: string, now: number = Date.now()): Promise<number> {
  requireSystem(actor);
  if (!DAY_RE.test(upTo) || upTo >= bkkDate(now)) throw new DbInputError("only days that have ended can be closed");
  const last = await db.prepare(`SELECT max(day) AS d FROM close_days`).first<{ d: string | null }>();
  let from = last?.d ? addDays(last.d, 1) : null;
  if (!from) {
    const oldest = await db.prepare(`SELECT min(sale_date) AS d FROM sales WHERE status = 'pooled' AND partner_id IS NOT NULL`).first<{ d: string | null }>();
    from = oldest?.d && oldest.d < upTo ? oldest.d : upTo;
  }
  const days: string[] = [];
  for (let d = from; d <= upTo && days.length < 400; d = addDays(d, 1)) days.push(d);
  if (!days.length) return 0;
  await db.batch(days.map((d) => db.prepare(`INSERT INTO close_days (day, created_at) VALUES (?, ?) ON CONFLICT (day) DO NOTHING`).bind(d, now)));
  return days.length;
}

export type CloseSummary = { day: string | null; closed: number; daysDone: string[]; waiting: string | null };

/**
 * Cron: closes the oldest open day, a few partners per call, then the next day. Stops while purchases or refunds
 * from Bisedd are still waiting in the inbox, so a close never misses one that has already arrived.
 */
export async function runCloses(
  db: D1Database,
  actor: Actor,
  opts: { now?: number; maxPartners?: number } = {},
): Promise<CloseSummary> {
  requireSystem(actor);
  const now = opts.now ?? Date.now();
  let budget = Math.min(Math.max(opts.maxPartners ?? 10, 1), 50);
  const summary: CloseSummary = { day: null, closed: 0, daysDone: [], waiting: null };
  const inbox = await db
    .prepare(`SELECT count(*) AS n FROM inbound_events WHERE status = 'pending' AND next_attempt_at <= ? AND type IN ('payment.succeeded', 'payment.refunded', 'referral.attributed', 'referral.changed')`)
    .bind(now)
    .first<{ n: number }>();
  if ((inbox?.n ?? 0) > 0) return { ...summary, waiting: `${inbox!.n} inbox events first` };
  const test = await countTest(db, actor, now);
  const today = bkkDate(now);
  while (budget > 0) {
    const open = await db.prepare(`SELECT day FROM close_days WHERE status = 'open' ORDER BY day LIMIT 1`).first<{ day: string }>();
    if (!open || open.day >= today) break;
    summary.day = open.day;
    const { results } = await db
      .prepare(
        `SELECT DISTINCT s.partner_id FROM sales s
         WHERE s.status = 'pooled' AND s.partner_id IS NOT NULL AND s.sale_date <= ?1 AND (s.livemode = 1 OR ?2 = 1)
           -- FR-R46: a suspended (or closed) partner earns no new commission
           AND EXISTS (SELECT 1 FROM partners p WHERE p.id = s.partner_id AND p.status IN ('active', 'verified'))
           AND NOT EXISTS (SELECT 1 FROM commission_runs r WHERE r.partner_id = s.partner_id AND r.close_date = ?1)
         LIMIT ?3`,
      )
      .bind(open.day, test, budget)
      .all<{ partner_id: string }>();
    if (!results.length) {
      const n = await db.prepare(`SELECT count(*) AS n FROM commission_runs WHERE close_date = ?`).bind(open.day).first<{ n: number }>();
      await db.prepare(`UPDATE close_days SET status = 'done', partners = ?, done_at = ? WHERE day = ? AND status = 'open'`).bind(n?.n ?? 0, now, open.day).run();
      summary.daysDone.push(open.day);
      continue;
    }
    for (const r of results) {
      await closePartnerDay(db, actor, r.partner_id, open.day, now);
      summary.closed++;
      budget--;
    }
  }
  return summary;
}

type PoolRow = { id: string; sale_date: string; amount: number; dispute_status: string | null };

/** FR-R22–R27 for one partner and day. Writes nothing if that close already exists (FR-R29). */
export async function closePartnerDay(db: D1Database, actor: Actor, partnerId: string, day: string, now: number = Date.now()): Promise<string | null> {
  requireSystem(actor);
  if (await db.prepare(`SELECT 1 AS x FROM commission_runs WHERE partner_id = ? AND close_date = ?`).bind(partnerId, day).first()) return null;
  const { id: scheduleId, schedule } = await scheduleFor(db, day);
  const test = await countTest(db, actor, now);
  const { results: pool } = await db
    .prepare(
      `SELECT id, sale_date, amount_satang - refunded_satang AS amount, dispute_status FROM sales
       WHERE partner_id = ? AND status = 'pooled' AND sale_date <= ? AND (livemode = 1 OR ? = 1) AND program_id = 'bisedd' ORDER BY sale_date, id`,
    )
    .bind(partnerId, day, test)
    .all<PoolRow>();
  const r = closeDay(day, pool.map((s) => ({ id: s.id, saleDate: s.sale_date, amountSatang: s.amount })), schedule);

  let held: string | null = null;
  if (r.commissionSatang > 0) {
    const hold = (await getSetting<{ min_satang: number; multiple: number; lookback_days: number; new_partner_days?: number }>(db, actor, "anomaly_hold", now))
      ?? { min_satang: 1_000_000, multiple: 5, lookback_days: 30 };
    const [before, first, age] = await db.batch<{ n: number }>([
      db.prepare(`SELECT coalesce(sum(amount_satang), 0) AS n FROM sales WHERE partner_id = ? AND sale_date BETWEEN ? AND ? AND status <> 'void'`)
        .bind(partnerId, addDays(day, -hold.lookback_days), addDays(day, -1)),
      db.prepare(`SELECT count(*) AS n FROM ledger_entries WHERE partner_id = ? AND kind = 'commission'`).bind(partnerId),
      db.prepare(`SELECT created_at AS n FROM partners WHERE id = ?`).bind(partnerId),
    ]);
    const joined = bkkDate(Number(age.results[0]?.n ?? 0));
    const paid = new Set(r.commissioned);
    held = holdReason({
      poolSatang: r.poolSatang,
      // FR-R27 "ค่าเฉลี่ย 30 วันก่อน": the partner's daily sales over the lookback days
      previousPoolsSatang: [Number(before.results[0]?.n ?? 0)],
      lookbackDays: hold.lookback_days,
      minSatang: hold.min_satang,
      multiple: hold.multiple,
      firstCommission: Number(first.results[0]?.n ?? 0) === 0,
      disputeOpen: pool.some((s) => paid.has(s.id) && s.dispute_status === "open"),
      newPartner: hold.new_partner_days != null && day < addDays(joined, hold.new_partner_days),
    });
  }

  const runId = newId("cr");
  const ids = (list: string[]) => JSON.stringify(list);
  const runExists = `EXISTS (SELECT 1 FROM commission_runs WHERE id = ?)`;
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO commission_runs (id, partner_id, close_date, schedule_id, pool_satang, rate_bp, commission_satang, sales_paid, sales_expired, sales_carried, held_reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (partner_id, close_date) DO NOTHING`,
      )
      .bind(runId, partnerId, day, scheduleId, r.poolSatang, r.rateBp, r.commissionSatang, r.commissioned.length, r.expired.length, r.carried.length, held, now),
    // Only this run's own rows change: if another run of the same close won the insert, these do nothing.
    db
      .prepare(`UPDATE sales SET status = 'commissioned', commission_run_id = ?, updated_at = ? WHERE id IN (SELECT value FROM json_each(?)) AND status = 'pooled' AND ${runExists}`)
      .bind(runId, now, ids(r.commissioned), runId),
    db
      .prepare(`UPDATE sales SET status = 'expired', commission_run_id = ?, updated_at = ? WHERE id IN (SELECT value FROM json_each(?)) AND status = 'pooled' AND ${runExists}`)
      .bind(runId, now, ids(r.expired), runId),
  ];
  if (r.commissionSatang > 0) {
    statements.push(
      db
        .prepare(
          `INSERT INTO ledger_entries (id, partner_id, kind, amount_satang, entry_date, ref_table, ref_id, note, created_by, created_at)
           SELECT ?, ?, 'commission', ?, ?, 'commission_runs', ?, ?, 'close', ? WHERE ${runExists}
           ON CONFLICT (kind, ref_table, ref_id) DO NOTHING`,
        )
        .bind(newId("le"), partnerId, r.commissionSatang, day, runId, `${r.poolSatang} × ${r.rateBp} bp`, now, runId),
    );
  }
  statements.push(
    auditStatement(db, actor, "commission.close", { table: "commission_runs", id: runId },
      { partner_id: partnerId, close_date: day, pool_satang: r.poolSatang, rate_bp: r.rateBp, commission_satang: r.commissionSatang,
        paid: r.commissioned.length, expired: r.expired.length, carried: r.carried.length, held_reason: held, schedule_id: scheduleId }, now),
  );
  await db.batch(statements);
  return runId;
}

// ---------------------------------------------------------------------------------------------------------------
// What a partner sees (FR-R24 expiry dates, balance) — never a guarantee of income
// ---------------------------------------------------------------------------------------------------------------

export type MyCommission = {
  balance_satang: number;
  commission_satang: number;
  clawback_satang: number;
  held_satang: number;
  /** sales still waiting for the pool to reach the minimum, with their last close (FR-R24) */
  pool: { sale_date: string; amount_satang: number; last_close: string; is_self: boolean }[];
  pool_satang: number;
  min_satang: number;
  runs: { close_date: string; pool_satang: number; rate_bp: number; commission_satang: number; held: boolean }[];
};

export async function myCommission(db: D1Database, actor: Actor, now: number = Date.now()): Promise<MyCommission> {
  const partnerId = requirePartner(actor);
  const test = await countTest(db, actor, now);
  const today = bkkDate(now);
  const { schedule } = await scheduleFor(db, today);
  const [ledger, held, pool, runs] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT kind, coalesce(sum(amount_satang), 0) AS n FROM ledger_entries WHERE partner_id = ? GROUP BY kind`).bind(partnerId),
    db.prepare(`SELECT coalesce(sum(commission_satang), 0) AS n FROM commission_runs WHERE partner_id = ? AND held_reason IS NOT NULL AND released_at IS NULL`).bind(partnerId),
    db.prepare(`SELECT s.sale_date, s.amount_satang - s.refunded_satang AS amount_satang, coalesce(c.is_self, 0) AS is_self
                FROM sales s LEFT JOIN customers c ON c.customer_ref = s.customer_ref
                WHERE s.partner_id = ? AND s.status = 'pooled' AND (s.livemode = 1 OR ? = 1) ORDER BY s.sale_date, s.id LIMIT 500`).bind(partnerId, test),
    db.prepare(`SELECT close_date, pool_satang, rate_bp, commission_satang, held_reason FROM commission_runs
                WHERE partner_id = ? AND commission_satang > 0 ORDER BY close_date DESC LIMIT 30`).bind(partnerId),
  ]);
  const byKind = Object.fromEntries(ledger.results.map((r) => [String(r.kind), Number(r.n)]));
  const poolRows = pool.results.map((r) => ({
    sale_date: String(r.sale_date), amount_satang: Number(r.amount_satang), is_self: Number(r.is_self) === 1,
    last_close: lastCloseDate(String(r.sale_date), schedule),
  }));
  return {
    balance_satang: Object.values(byKind).reduce((a, b) => a + b, 0),
    commission_satang: byKind.commission ?? 0,
    clawback_satang: -(byKind.clawback ?? 0),
    held_satang: Number(held.results[0]?.n ?? 0),
    pool: poolRows,
    pool_satang: poolRows.reduce((n, r) => n + r.amount_satang, 0),
    min_satang: schedule.minSatang,
    runs: runs.results.map((r) => ({
      close_date: String(r.close_date), pool_satang: Number(r.pool_satang), rate_bp: Number(r.rate_bp),
      commission_satang: Number(r.commission_satang), held: r.held_reason !== null,
    })),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------------------------------------------

export type CommissionOverview = {
  open_days: string[];
  last_done: { day: string; partners: number; done_at: number | null } | null;
  held: { id: string; partner_id: string; display_name: string; close_date: string; pool_satang: number; commission_satang: number; held_reason: string }[];
  owed_satang: number;
};

export async function commissionOverview(db: D1Database, actor: Actor): Promise<CommissionOverview> {
  requireRole(actor, "reviewer");
  const [open, done, held, owed] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT day FROM close_days WHERE status = 'open' ORDER BY day LIMIT 10`),
    db.prepare(`SELECT day, partners, done_at FROM close_days WHERE status = 'done' ORDER BY day DESC LIMIT 1`),
    db.prepare(`SELECT r.id, r.partner_id, p.display_name, r.close_date, r.pool_satang, r.commission_satang, r.held_reason
                FROM commission_runs r JOIN partners p ON p.id = r.partner_id
                WHERE r.held_reason IS NOT NULL AND r.released_at IS NULL ORDER BY r.close_date DESC LIMIT 50`),
    db.prepare(`SELECT coalesce(sum(amount_satang), 0) AS n FROM ledger_entries`),
  ]);
  const d = done.results[0];
  return {
    open_days: open.results.map((r) => String(r.day)),
    last_done: d ? { day: String(d.day), partners: Number(d.partners), done_at: (d.done_at as number | null) ?? null } : null,
    held: held.results as CommissionOverview["held"],
    owed_satang: Number(owed.results[0]?.n ?? 0),
  };
}
