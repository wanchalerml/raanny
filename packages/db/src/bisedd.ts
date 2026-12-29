import { clawbackFor } from "@raanny/commission-core";
import type { D1Database, D1PreparedStatement } from "./d1-types";
import { DbAuthError, DbInputError, requirePartner, requireRole, type Actor } from "./actor";
import { auditStatement } from "./audit";
import { resolveCode } from "./codes";
import { newId } from "./ids";
import { recordWhtIssued } from "./payouts";
import { eventTimeOk, getProgram, planConversion, planConversionRefund, planConversionReversal } from "./programs";
import { getSetting } from "./settings";
import { bkkDate } from "./time";

// R2: the Raanny side of the contract with Bisedd (docs/SPEC.md IC-02–IC-04, FR-R19–R20, FR-R40–R42, FR-R56;
// docs/SPEC-D1.md FR-R60–R62). Bisedd's side: wanchalerml/bisedd#150 (its migration 0086).

export const API_VERSION = "2026-11-03";

export const EVENT_TYPES = [
  "referral.attributed", "referral.changed", "payment.succeeded", "payment.refunded", "dispute.updated", "payout.wht_issued",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export type Envelope = { id: string; type: string; created_at: string; api_version: string; data: Record<string, unknown> };

function requireBisedd(actor: Actor): void {
  if (actor.kind !== "bisedd") throw new DbAuthError("requires the Bisedd integration");
}

function requireSystem(actor: Actor): void {
  if (actor.kind !== "system") throw new DbAuthError("requires a system job");
}

// ---------------------------------------------------------------------------------------------------------------
// Parsing (Bisedd's data is checked again here: a signature proves who sent it, not that it is well formed)
// ---------------------------------------------------------------------------------------------------------------

/** ISO 8601 with an offset or Z (Bisedd sends "+07:00" for data times, "Z" for envelope times) → ms. */
export function parseTime(v: unknown): number | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(v)) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : null;
}

const REF = (prefix: string) => new RegExp(`^${prefix}_[A-Za-z0-9]{8,60}$`);
const isRef = (v: unknown, prefix: string): v is string => typeof v === "string" && REF(prefix).test(v);
const isSatang = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const optStr = (v: unknown, max: number): string | null => (typeof v === "string" && v.length > 0 ? v.slice(0, max) : null);

/** Checks the envelope of IC-03. Returns a message for the first problem, or null. */
export function envelopeProblem(e: unknown): string | null {
  if (!e || typeof e !== "object" || Array.isArray(e)) return "body is not a JSON object";
  const o = e as Record<string, unknown>;
  if (typeof o.id !== "string" || !/^[A-Za-z0-9_:.-]{1,100}$/.test(o.id)) return "id";
  if (typeof o.type !== "string" || !/^[a-z_.]{1,50}$/.test(o.type)) return "type";
  if (parseTime(o.created_at) === null) return "created_at";
  if (typeof o.api_version !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(o.api_version)) return "api_version";
  if (!o.data || typeof o.data !== "object" || Array.isArray(o.data)) return "data";
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// IC-02: code lookup for Bisedd
// ---------------------------------------------------------------------------------------------------------------

export type CodeLookup = { code: string; primary_code: string; display_name: string; active: boolean };

/** null = 404. Old codes still resolve (FR-R12) and answer with the current primary code. */
export async function lookupCodeForBisedd(db: D1Database, actor: Actor, code: string): Promise<CodeLookup | null> {
  requireBisedd(actor);
  const r = await resolveCode(db, code);
  if (!r) return null;
  return { code: code.trim().toUpperCase(), primary_code: r.primaryCode, display_name: r.displayName, active: r.active };
}

// ---------------------------------------------------------------------------------------------------------------
// IC-03: the inbox (FR-R62: verify → store → 200 → process in the next cron run)
// ---------------------------------------------------------------------------------------------------------------

/** Stores one verified event. Re-sent events (same id) are no-ops. */
export async function recordInboundEvent(
  db: D1Database,
  actor: Actor,
  e: Envelope,
  now: number = Date.now(),
): Promise<{ duplicate: boolean }> {
  requireBisedd(actor);
  const problem = envelopeProblem(e);
  if (problem) throw new DbInputError(`invalid event: ${problem}`);
  const known = (EVENT_TYPES as readonly string[]).includes(e.type);
  const res = await db
    .prepare(
      `INSERT INTO inbound_events (event_id, type, api_version, created_at, data, source, received_at, status, next_attempt_at, processed_at, result)
       VALUES (?, ?, ?, ?, ?, 'webhook', ?, ?, ?, ?, ?) ON CONFLICT (event_id) DO NOTHING`,
    )
    .bind(e.id, e.type, e.api_version, parseTime(e.created_at)!, JSON.stringify(e.data), now,
      known ? "pending" : "ignored", now, known ? null : now, known ? null : "unknown event type")
    .run();
  return { duplicate: (res.meta.changes ?? 0) === 0 };
}

type InboundRow = {
  event_id: string; type: string; data: string; source: "webhook" | "reconcile"; received_at: number; attempts: number; program_id: string;
};

// ---------------------------------------------------------------------------------------------------------------
// Partner API 2026-12 (IC-12, M1): one envelope for every program — {id, type, program, created_at, api_version,
// livemode, data}. Live events join the same inbox as IC-03 (event_id prefixed by the program unless it is Bisedd);
// test events (livemode=false) are only kept in test_events. IC-03 (2026-11-03, no "program") is unchanged.
// ---------------------------------------------------------------------------------------------------------------

export const API_VERSION_V2 = "2026-12";
export const EVENT_TYPES_V2 = [...EVENT_TYPES, "conversion", "conversion.reversed"] as const;
export type EnvelopeV2 = Envelope & { program: string; livemode: boolean };

export function envelopeV2Problem(e: unknown): string | null {
  // the IC-03 checks, except api_version which is "2026-12" here, not a date
  const p = envelopeProblem(e && typeof e === "object" && !Array.isArray(e) ? { ...(e as object), api_version: "2026-11-03" } : e);
  if (p) return p;
  const o = e as Record<string, unknown>;
  if ((o.id as string).length > 79) return "id";
  if (o.api_version !== API_VERSION_V2) return "api_version";
  if (typeof o.program !== "string" || !/^[a-z0-9-]{2,40}$/.test(o.program)) return "program";
  if (typeof o.livemode !== "boolean") return "livemode";
  return null;
}

/**
 * Stores one verified 2026-12 event. The caller has checked the signature of the program's secret (or Bisedd's).
 * Returns duplicate for a re-send, test for livemode=false (never processed into the ledger).
 */
export async function recordProgramEvent(
  db: D1Database, actor: Actor, e: EnvelopeV2, now: number = Date.now(),
): Promise<{ duplicate: boolean; test: boolean }> {
  if (actor.kind !== "bisedd" && actor.kind !== "system") throw new DbAuthError("requires a signed sender");
  const problem = envelopeV2Problem(e);
  if (problem) throw new DbInputError(`invalid event: ${problem}`);
  const program = await db.prepare(`SELECT id FROM programs WHERE id = ?`).bind(e.program).first();
  if (!program) throw new DbInputError("invalid event: program");
  const eventId = e.program === "bisedd" ? e.id : `${e.program}:${e.id}`;
  if (!e.livemode) {
    const r = await db
      .prepare(`INSERT INTO test_events (event_id, program_id, type, data, received_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (event_id) DO NOTHING`)
      .bind(eventId, e.program, e.type, JSON.stringify(e.data), now)
      .run();
    return { duplicate: (r.meta.changes ?? 0) === 0, test: true };
  }
  const known = (EVENT_TYPES_V2 as readonly string[]).includes(e.type);
  const res = await db
    .prepare(
      `INSERT INTO inbound_events (event_id, type, api_version, created_at, data, source, received_at, status, next_attempt_at, processed_at, result, program_id)
       VALUES (?, ?, ?, ?, ?, 'webhook', ?, ?, ?, ?, ?, ?) ON CONFLICT (event_id) DO NOTHING`,
    )
    .bind(eventId, e.type, e.api_version, parseTime(e.created_at)!, JSON.stringify(e.data), now,
      known ? "pending" : "ignored", now, known ? null : now, known ? null : "unknown event type", e.program)
    .run();
  return { duplicate: (res.meta.changes ?? 0) === 0, test: false };
}

async function applyConversionEvent(db: D1Database, actor: Actor, row: InboundRow, d: Record<string, unknown>, now: number): Promise<Outcome> {
  const occurredAt = parseTime(d.occurred_at);
  const kinds = ["lead", "signup", "tutorial", "order"];
  const ref = typeof d.conversion_ref === "string" ? d.conversion_ref : "";
  if (!/^[A-Za-z0-9_:.-]{1,80}$/.test(ref)) return { kind: "failed", result: "conversion_ref" };
  if (typeof d.kind !== "string" || !kinds.includes(d.kind)) return { kind: "failed", result: "kind" };
  if (!isSatang(d.amount_satang)) return { kind: "failed", result: "amount_satang" };
  if (occurredAt === null) return { kind: "failed", result: "occurred_at" };
  if (!eventTimeOk(occurredAt, row.received_at)) return { kind: "failed", result: "occurred_at is in the future" };
  const plan = await planConversion(db, actor, {
    programId: row.program_id, conversionRef: ref, eventId: row.event_id,
    code: optStr(d.code, 32), clickId: optStr(d.click_id, 40), customerRef: optStr(d.customer_ref, 64),
    kind: d.kind as "lead" | "signup" | "tutorial" | "order", stage: optStr(d.stage, 20), package: optStr(d.package, 20),
    amountSatang: d.amount_satang, occurredAt, receivedAt: row.received_at, source: "webhook",
  }, now);
  if (plan.duplicate) return { kind: "ignored", result: `duplicate conversion ${plan.id}` };
  return { kind: "done", result: `${plan.status} ${plan.commission_satang}${plan.reason ? ` (${plan.reason})` : ""}`, statements: plan.statements };
}

/**
 * M2 (FR-R78, RAANNY-B3 approved by Kelvin 7 Nov 2569): payment.succeeded of another program = a conversion
 * (kind order, conversion_ref = payment_ref, amount before VAT, partner from the bound customer > code > click_id);
 * payment.refunded = a clawback in proportion. A manual program (cars-rental) only keeps the event for reference;
 * referral.attributed is noted (the payment carries code/click_id itself). Other types are kept, not used.
 */
async function applyProgramPaymentEvent(db: D1Database, actor: Actor, row: InboundRow, d: Record<string, unknown>, now: number): Promise<Outcome> {
  const program = await getProgram(db, row.program_id);
  if (!program) return { kind: "failed", result: `unknown program ${row.program_id}` };
  if (row.type === "referral.attributed") return { kind: "ignored", result: "attribution noted (the payment carries code/click_id)" };
  if (row.type !== "payment.succeeded" && row.type !== "payment.refunded") return { kind: "ignored", result: `${row.type} is not used for program ${program.id}` };
  if (program.source_kind === "manual") return { kind: "ignored", result: `kept for reference: ${program.id} is confirmed by hand at /admin/conversions` };
  if (program.rule.type === "tiered") return { kind: "ignored", result: `${program.id} is a tiered program (nightly close), not per payment` };
  if (row.type === "payment.succeeded") {
    const paidAt = parseTime(d.paid_at);
    const amount = isSatang(d.amount_satang) ? d.amount_satang : isSatang(d.amount_ex_vat_satang) ? d.amount_ex_vat_satang : null;
    if (!isRef(d.payment_ref, "py") || paidAt === null || amount === null) return { kind: "failed", result: "invalid payment.succeeded data" };
    if (!eventTimeOk(paidAt, row.received_at)) return { kind: "failed", result: "paid_at is in the future" };
    const plan = await planConversion(db, actor, {
      programId: program.id, conversionRef: d.payment_ref, eventId: row.event_id, kind: "order", amountSatang: amount, occurredAt: paidAt, receivedAt: row.received_at, source: "webhook",
      code: optStr(d.code, 32), clickId: optStr(d.click_id, 40), customerRef: isRef(d.customer_ref, "cus") ? d.customer_ref : null,
    }, now);
    if (plan.duplicate) return { kind: "ignored", result: `duplicate payment ${d.payment_ref}` };
    return { kind: "done", result: `${plan.status} ${plan.commission_satang}${plan.reason ? ` (${plan.reason})` : ""}`, statements: plan.statements };
  }
  const refundedAt = parseTime(d.refunded_at);
  const amount = isSatang(d.amount_satang) ? d.amount_satang : isSatang(d.amount_ex_vat_satang) ? d.amount_ex_vat_satang : null;
  if (!isRef(d.refund_ref, "rf") || !isRef(d.payment_ref, "py") || refundedAt === null || amount === null) return { kind: "failed", result: "invalid payment.refunded data" };
  if (!eventTimeOk(refundedAt, row.received_at)) return { kind: "failed", result: "refunded_at is in the future" };
  const plan = await planConversionRefund(db, actor, { programId: program.id, refundRef: d.refund_ref, paymentRef: d.payment_ref, amountSatang: amount, refundedAt, eventId: row.event_id }, now);
  if (!plan.found) return { kind: "wait", result: "payment not received yet" };
  if (plan.duplicate) return { kind: "ignored", result: `duplicate refund ${d.refund_ref}` };
  return { kind: "done", result: `refund, clawback ${plan.clawback_satang}`, statements: plan.statements };
}

async function applyConversionReversed(db: D1Database, actor: Actor, row: InboundRow, d: Record<string, unknown>, now: number): Promise<Outcome> {
  const ref = typeof d.conversion_ref === "string" ? d.conversion_ref : "";
  const plan = await planConversionReversal(db, actor, row.program_id, ref, optStr(d.reason, 200) ?? "reversed by seller", now);
  if (!plan.found) return { kind: "wait", result: "conversion not received yet" };
  if (!plan.statements.length) return { kind: "ignored", result: "already reversed" };
  return { kind: "done", result: `reversed, clawback ${plan.clawback_satang}`, statements: plan.statements };
}

type Outcome =
  | { kind: "done"; result: string; statements: D1PreparedStatement[] }
  | { kind: "ignored"; result: string }
  | { kind: "wait"; result: string }
  | { kind: "failed"; result: string };

const WAIT_LIMIT_MS = 3 * 86_400_000;

/** Wait before the next try of an event whose sale/customer has not arrived yet: 5 min doubling, at most 6 h. */
export function retryDelay(attempts: number): number {
  return Math.min(5 * 60_000 * 2 ** Math.max(attempts - 1, 0), 6 * 3_600_000);
}

export type ProcessSummary = { processed: number; done: number; ignored: number; waiting: number; failed: number };

/** Cron (FR-R60/R62): processes due events oldest first. Every step is safe to repeat. */
export async function processInboundEvents(
  db: D1Database,
  actor: Actor,
  opts: { now?: number; limit?: number } = {},
): Promise<ProcessSummary> {
  requireSystem(actor);
  const now = opts.now ?? Date.now();
  const limit = Math.min(Math.max(opts.limit ?? 25, 1), 100);
  const { results } = await db
    .prepare(
      `SELECT event_id, type, data, source, received_at, attempts, program_id FROM inbound_events
       WHERE status = 'pending' AND next_attempt_at <= ?
       ORDER BY received_at,
                CASE type WHEN 'referral.attributed' THEN 0 WHEN 'referral.changed' THEN 1 WHEN 'payment.succeeded' THEN 2 ELSE 3 END,
                created_at, event_id
       LIMIT ?`,
    )
    .bind(now, limit)
    .all<InboundRow>();
  const summary: ProcessSummary = { processed: 0, done: 0, ignored: 0, waiting: 0, failed: 0 };
  for (const row of results) {
    summary.processed++;
    let outcome: Outcome;
    try {
      outcome = await applyEvent(db, actor, row, now);
    } catch (e) {
      console.error(JSON.stringify({ inbound_event: row.event_id, error: String(e) }));
      outcome = { kind: "wait", result: `error: ${String(e).slice(0, 200)}` };
    }
    const attempts = row.attempts + 1;
    if (outcome.kind === "wait" && now - row.received_at > WAIT_LIMIT_MS) {
      outcome = { kind: "failed", result: `gave up after 3 days: ${outcome.result}` };
    }
    const mark = (status: string, next: number, processed: number | null) =>
      db
        .prepare(`UPDATE inbound_events SET status = ?, attempts = ?, next_attempt_at = ?, processed_at = ?, result = ? WHERE event_id = ?`)
        .bind(status, attempts, next, processed, outcome.result.slice(0, 500), row.event_id);
    switch (outcome.kind) {
      case "done":
        await db.batch([...outcome.statements, mark("done", now, now)]);
        summary.done++;
        break;
      case "ignored":
        await mark("ignored", now, now).run();
        summary.ignored++;
        break;
      case "wait":
        await mark("pending", now + retryDelay(attempts), null).run();
        summary.waiting++;
        break;
      case "failed":
        await mark("failed", now, now).run();
        summary.failed++;
        break;
    }
  }
  return summary;
}

function applyEvent(db: D1Database, actor: Actor, row: InboundRow, now: number): Promise<Outcome> {
  const data = JSON.parse(row.data) as Record<string, unknown>;
  if (row.type === "conversion") return applyConversionEvent(db, actor, row, data, now);
  if (row.type === "conversion.reversed") return applyConversionReversed(db, actor, row, data, now);
  // M2 (RAANNY-B3): Bisedd's payment events of other programs become conversions of that program
  if (row.program_id !== "bisedd") return applyProgramPaymentEvent(db, actor, row, data, now);
  switch (row.type) {
    case "referral.attributed":
      return applyAttributed(db, actor, row, data, now);
    case "referral.changed":
      return applyChanged(db, actor, row, data, now);
    case "payment.succeeded":
      return applyPayment(db, actor, row, data, now);
    case "payment.refunded":
      return applyRefund(db, actor, row, data, now);
    case "dispute.updated":
      return applyDispute(db, actor, row, data, now);
    case "payout.wht_issued":
      return applyWhtIssued(db, actor, data, now);
    default:
      return Promise.resolve({ kind: "ignored", result: "unknown event type" });
  }
}

/** The stats key of a customer: '#self' own business, '#code' typed/spoken code (FR-R41), else its link ('' = main page). */
const KEY_SQL = (c: string) =>
  `CASE WHEN ${c}.is_self = 1 THEN '#self' WHEN ${c}.via = 'code' THEN '#code' ELSE coalesce(${c}.link_id, '') END`;

/** first_paid_at (and the end of the binding, FR-R19) from the sales a customer already has. */
function customerFirstPaid(db: D1Database, customerRef: string, bindMonths: number | null, now: number): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE customers SET
         first_paid_at = (SELECT min(paid_at) FROM sales WHERE customer_ref = ?1),
         bound_until = CASE WHEN ?2 IS NULL THEN NULL
                            ELSE (SELECT CAST(strftime('%s', min(paid_at) / 1000, 'unixepoch', '+' || ?2 || ' months') AS INTEGER) * 1000
                                  FROM sales WHERE customer_ref = ?1) END,
         updated_at = ?3
       WHERE customer_ref = ?1`,
    )
    .bind(customerRef, bindMonths, now);
}

async function applyAttributed(db: D1Database, actor: Actor, row: InboundRow, d: Record<string, unknown>, now: number): Promise<Outcome> {
  const signedUp = parseTime(d.signed_up_at);
  if (!isRef(d.customer_ref, "cus") || typeof d.code !== "string" || !["link", "code"].includes(d.via as string) || signedUp === null) {
    return { kind: "failed", result: "invalid referral.attributed data" };
  }
  const customerRef = d.customer_ref;
  if (await db.prepare(`SELECT 1 AS x FROM customers WHERE customer_ref = ?`).bind(customerRef).first()) {
    return { kind: "ignored", result: "customer already known" };
  }
  const code = d.code.slice(0, 32);
  const resolved = await resolveCode(db, code);
  const partnerId = resolved?.partnerId ?? null;
  let clickId: string | null = null;
  let linkId: string | null = null;
  if (d.via === "link" && typeof d.click_id === "string" && partnerId) {
    const click = await db
      .prepare(`SELECT partner_id, link_id FROM clicks WHERE id = ?`)
      .bind(d.click_id.slice(0, 64))
      .first<{ partner_id: string; link_id: string | null }>();
    if (click && click.partner_id === partnerId) {
      clickId = d.click_id;
      linkId = click.link_id;
    }
  }
  const bindMonths = (await getSetting<number | null>(db, actor, "bind_months", now)) ?? null;
  return {
    kind: "done",
    result: partnerId ? `customer of ${partnerId}` : `unknown code ${code}`,
    statements: [
      db
        .prepare(
          `INSERT INTO customers (customer_ref, partner_id, code, via, click_id, link_id, signed_up_at, signup_day, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (customer_ref) DO NOTHING`,
        )
        .bind(customerRef, partnerId, code.toUpperCase(), d.via, clickId, linkId, signedUp, bkkDate(signedUp), now, now),
      // Events can arrive out of order: purchases that came first now find their partner.
      db
        .prepare(`UPDATE sales SET partner_id = ?, status = 'pooled', updated_at = ? WHERE customer_ref = ? AND status = 'unattributed' AND ? IS NOT NULL`)
        .bind(partnerId, now, customerRef, partnerId),
      db.prepare(`UPDATE refunds SET partner_id = ? WHERE partner_id IS NULL AND sale_id IN (SELECT id FROM sales WHERE customer_ref = ?)`).bind(partnerId, customerRef),
      customerFirstPaid(db, customerRef, bindMonths, now),
      auditStatement(db, actor, "customer.attributed", { table: "customers", id: customerRef },
        { event_id: row.event_id, partner_id: partnerId, code, via: d.via, link_id: linkId }, now),
    ],
  };
}

async function applyChanged(db: D1Database, actor: Actor, row: InboundRow, d: Record<string, unknown>, now: number): Promise<Outcome> {
  const changedAt = parseTime(d.changed_at);
  if (!isRef(d.customer_ref, "cus") || typeof d.new_code !== "string" || changedAt === null) {
    return { kind: "failed", result: "invalid referral.changed data" };
  }
  const cust = await db
    .prepare(`SELECT partner_id, first_paid_at FROM customers WHERE customer_ref = ?`)
    .bind(d.customer_ref)
    .first<{ partner_id: string | null; first_paid_at: number | null }>();
  if (!cust) return { kind: "wait", result: "customer not known yet" };
  // FR-R19: the partner can change only until the first purchase.
  if (cust.first_paid_at !== null && changedAt > cust.first_paid_at) {
    return { kind: "ignored", result: "change after the first purchase" };
  }
  const code = d.new_code.slice(0, 32);
  const partnerId = (await resolveCode(db, code))?.partnerId ?? null;
  // B2 (IC-11): Bisedd now sends how the new code came (link + click, or typed). Older events had neither = typed.
  const via = d.via === "link" ? "link" : "code";
  let clickId: string | null = null;
  let linkId: string | null = null;
  if (via === "link" && typeof d.click_id === "string" && partnerId) {
    const click = await db.prepare(`SELECT partner_id, link_id FROM clicks WHERE id = ?`).bind(d.click_id.slice(0, 64)).first<{ partner_id: string; link_id: string | null }>();
    if (click && click.partner_id === partnerId) {
      clickId = d.click_id;
      linkId = click.link_id;
    }
  }
  return {
    kind: "done",
    result: `partner ${cust.partner_id ?? "-"} → ${partnerId ?? "-"}`,
    statements: [
      db
        .prepare(`UPDATE customers SET partner_id = ?, code = ?, via = ?, click_id = ?, link_id = ?, is_self = 0, self_marked_by = NULL, updated_at = ? WHERE customer_ref = ?`)
        .bind(partnerId, code.toUpperCase(), via, clickId, linkId, now, d.customer_ref),
      db
        .prepare(`UPDATE sales SET partner_id = ?, status = CASE WHEN ? IS NULL THEN 'unattributed' ELSE 'pooled' END, updated_at = ?
                  WHERE customer_ref = ? AND status IN ('unattributed', 'pooled') AND commission_run_id IS NULL`)
        .bind(partnerId, partnerId, now, d.customer_ref),
      auditStatement(db, actor, "customer.changed", { table: "customers", id: d.customer_ref },
        { event_id: row.event_id, from: cust.partner_id, to: partnerId, code }, now),
    ],
  };
}

async function applyPayment(db: D1Database, actor: Actor, row: InboundRow, d: Record<string, unknown>, now: number): Promise<Outcome> {
  const paidAt = parseTime(d.paid_at);
  if (!isRef(d.payment_ref, "py") || !isRef(d.customer_ref, "cus") || paidAt === null || !isSatang(d.amount_ex_vat_satang) ||
      !isSatang(d.vat_satang) || !["card", "promptpay", "bank_transfer"].includes(d.channel as string)) {
    return { kind: "failed", result: "invalid payment.succeeded data" };
  }
  const discount = isSatang(d.discount_satang) ? d.discount_satang : 0;
  const existing = await db
    .prepare(`SELECT amount_satang FROM sales WHERE payment_ref = ?`)
    .bind(d.payment_ref)
    .first<{ amount_satang: number }>();
  if (existing) {
    return { kind: "ignored", result: existing.amount_satang === d.amount_ex_vat_satang ? "duplicate" : `duplicate with another amount ${d.amount_ex_vat_satang}` };
  }
  const cust = await db
    .prepare(`SELECT partner_id, bound_until FROM customers WHERE customer_ref = ?`)
    .bind(d.customer_ref)
    .first<{ partner_id: string | null; bound_until: number | null }>();
  const partnerId = cust?.partner_id ?? null;
  const afterBinding = cust?.bound_until != null && paidAt > cust.bound_until;
  const status = afterBinding ? "void" : partnerId ? "pooled" : "unattributed";
  const taxHash = typeof d.payer_tax_id_hash === "string" && /^[0-9a-f]{64}$/.test(d.payer_tax_id_hash) ? d.payer_tax_id_hash : null;
  const id = newId("s");
  const bindMonths = (await getSetting<number | null>(db, actor, "bind_months", now)) ?? null;
  return {
    kind: "done",
    result: `sale ${id} ${status}`,
    statements: [
      db
        .prepare(
          `INSERT INTO sales (id, payment_ref, customer_ref, partner_id, paid_at, sale_date, amount_satang, vat_satang, discount_satang,
             channel, pack_code, is_auto_topup, invoice_no, payer_tax_id_hash, livemode, status, source, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (payment_ref) DO NOTHING`,
        )
        .bind(id, d.payment_ref, d.customer_ref, partnerId, paidAt, bkkDate(paidAt), d.amount_ex_vat_satang, d.vat_satang, discount,
          d.channel, optStr(d.pack_code, 40), d.is_auto_topup === true ? 1 : 0, optStr(d.invoice_no, 40), taxHash,
          d.livemode === false ? 0 : 1, status, row.source, now, now),
      customerFirstPaid(db, d.customer_ref, bindMonths, now),
      // FR-R20 (Q-R2-3): the payer's tax ID is the partner's own verified one → their own business.
      db
        .prepare(
          `UPDATE customers SET is_self = 1, self_marked_by = 'tax_id', updated_at = ?1
           WHERE customer_ref = ?2 AND partner_id = ?3 AND is_self = 0 AND ?4 IS NOT NULL
             AND EXISTS (SELECT 1 FROM partner_kyc WHERE partner_id = ?3 AND tax_id_hash = ?4 AND status = 'approved')`,
        )
        .bind(now, d.customer_ref, partnerId, taxHash),
      auditStatement(db, actor, "sale.recorded", { table: "sales", id },
        { event_id: row.event_id, payment_ref: d.payment_ref, partner_id: partnerId, amount_satang: d.amount_ex_vat_satang, status }, now),
    ],
  };
}

async function applyRefund(db: D1Database, actor: Actor, row: InboundRow, d: Record<string, unknown>, now: number): Promise<Outcome> {
  const at = parseTime(d.refunded_at);
  if (!isRef(d.refund_ref, "rf") || !isRef(d.payment_ref, "py") || at === null || !isSatang(d.amount_ex_vat_satang) ||
      d.amount_ex_vat_satang === 0 || !["refund", "chargeback"].includes(d.kind as string)) {
    return { kind: "failed", result: "invalid payment.refunded data" };
  }
  if (await db.prepare(`SELECT 1 AS x FROM refunds WHERE refund_ref = ?`).bind(d.refund_ref).first()) {
    return { kind: "ignored", result: "duplicate" };
  }
  const sale = await db
    .prepare(
      `SELECT s.id, s.partner_id, s.livemode, s.status, r.id AS run_id, r.rate_bp
       FROM sales s LEFT JOIN commission_runs r ON r.id = s.commission_run_id WHERE s.payment_ref = ?`,
    )
    .bind(d.payment_ref)
    .first<{ id: string; partner_id: string | null; livemode: number; status: string; run_id: string | null; rate_bp: number | null }>();
  if (!sale) return { kind: "wait", result: "sale not known yet" };
  const id = newId("r");
  // FR-R26: a refund of a sale already paid on claws back refund × the rate of that close (R3).
  const clawback = sale.status === "commissioned" && sale.partner_id && sale.run_id && sale.rate_bp
    ? clawbackFor(d.amount_ex_vat_satang, sale.rate_bp) : 0;
  const clawbackStatements: D1PreparedStatement[] = clawback > 0
    ? [
        db
          .prepare(
            `INSERT INTO ledger_entries (id, partner_id, kind, amount_satang, entry_date, ref_table, ref_id, note, created_by, created_at)
             SELECT ?, ?, 'clawback', ?, ?, 'refunds', ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM refunds WHERE id = ?)
             ON CONFLICT (kind, ref_table, ref_id) DO NOTHING`,
          )
          .bind(newId("le"), sale.partner_id, -clawback, bkkDate(at), id, `${d.kind} ${d.refund_ref} × ${sale.rate_bp} bp (run ${sale.run_id})`,
            "inbox", now, id),
      ]
    : [];
  return {
    kind: "done",
    result: clawback > 0 ? `refund ${id} clawback ${clawback}` : `refund ${id}`,
    statements: [
      db
        .prepare(
          `INSERT INTO refunds (id, refund_ref, sale_id, payment_ref, partner_id, amount_satang, kind, refunded_at, refund_date, livemode, source, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (refund_ref) DO NOTHING`,
        )
        .bind(id, d.refund_ref, sale.id, d.payment_ref, sale.partner_id, d.amount_ex_vat_satang, d.kind, at, bkkDate(at),
          d.livemode === false ? 0 : sale.livemode, row.source, now),
      // Recomputed from the refunds table, so repeating it never counts a refund twice. R3 turns refunds of
      // commissioned sales into clawbacks (FR-R26).
      db
        .prepare(
          `UPDATE sales SET
             refunded_satang = min(amount_satang, (SELECT coalesce(sum(amount_satang), 0) FROM refunds WHERE sale_id = ?1)),
             status = CASE WHEN status IN ('pooled', 'unattributed')
                            AND (SELECT coalesce(sum(amount_satang), 0) FROM refunds WHERE sale_id = ?1) >= amount_satang
                           THEN 'refunded' ELSE status END,
             updated_at = ?2
           WHERE id = ?1`,
        )
        .bind(sale.id, now),
      ...clawbackStatements,
      auditStatement(db, actor, "refund.recorded", { table: "refunds", id },
        { event_id: row.event_id, refund_ref: d.refund_ref, sale_id: sale.id, partner_id: sale.partner_id, amount_satang: d.amount_ex_vat_satang, kind: d.kind, clawback_satang: clawback }, now),
    ],
  };
}

// R4: Bisedd issued the 50 ทวิ for a paid payout line (IC-06 → payout.wht_issued).
async function applyWhtIssued(db: D1Database, actor: Actor, d: Record<string, unknown>, now: number): Promise<Outcome> {
  const issued = parseTime(d.issued_at);
  if (typeof d.item_id !== "string" || typeof d.cert_no !== "string" || issued === null) return { kind: "failed", result: "invalid payout.wht_issued data" };
  return (await recordWhtIssued(db, actor, d, issued, now))
    ? { kind: "done", result: `50 ทวิ ${d.cert_no.slice(0, 64)}`, statements: [] }
    : { kind: "ignored", result: "no paid payout line with this item_id" };
}

async function applyDispute(db: D1Database, actor: Actor, row: InboundRow, d: Record<string, unknown>, now: number): Promise<Outcome> {
  if (!isRef(d.payment_ref, "py") || !["open", "won", "lost"].includes(d.status as string)) {
    return { kind: "failed", result: "invalid dispute.updated data" };
  }
  const sale = await db.prepare(`SELECT id FROM sales WHERE payment_ref = ?`).bind(d.payment_ref).first<{ id: string }>();
  if (!sale) return { kind: "wait", result: "sale not known yet" };
  return {
    kind: "done",
    result: `dispute ${d.status}`,
    statements: [
      db.prepare(`UPDATE sales SET dispute_status = ?, updated_at = ? WHERE id = ?`).bind(d.status, now, sale.id),
      auditStatement(db, actor, "sale.dispute", { table: "sales", id: sale.id }, { event_id: row.event_id, status: d.status }, now),
    ],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// IC-04 / FR-R56: the nightly comparison with Bisedd's lists
// ---------------------------------------------------------------------------------------------------------------

/** The Bangkok day before `day`. */
export function previousDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

export type ReconcileResult = { status: "ok" | "mismatch"; added: number; mismatches: string[] };

/**
 * Adds what Bisedd has and Raanny missed (as inbound events, processed like webhooks) and lists differences.
 * `payments` / `refunds` are the `data` arrays of GET /partner/v1/payments|refunds?date=<day>.
 */
export async function reconcileDay(
  db: D1Database,
  actor: Actor,
  day: string,
  lists: { payments: unknown[]; refunds: unknown[] },
  now: number = Date.now(),
): Promise<ReconcileResult> {
  requireSystem(actor);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new DbInputError("day must be YYYY-MM-DD");
  const mismatches: string[] = [];
  const inserts: D1PreparedStatement[] = [];
  const add = (type: string, ref: string, data: unknown) =>
    inserts.push(
      db
        .prepare(
          `INSERT INTO inbound_events (event_id, type, api_version, created_at, data, source, received_at, next_attempt_at)
           VALUES (?, ?, ?, ?, ?, 'reconcile', ?, ?) ON CONFLICT (event_id) DO NOTHING`,
        )
        .bind(`reconcile:${ref}`, type, API_VERSION, now, JSON.stringify(data), now, now),
    );

  const { results: ours } = await db
    .prepare(`SELECT payment_ref, amount_satang, livemode FROM sales WHERE sale_date = ?`)
    .bind(day)
    .all<{ payment_ref: string; amount_satang: number; livemode: number }>();
  const ourByRef = new Map(ours.map((s) => [s.payment_ref, s]));
  const theirRefs = new Set<string>();
  for (const p of lists.payments) {
    const o = p as Record<string, unknown>;
    if (!isRef(o?.payment_ref, "py")) {
      mismatches.push("payment without a valid payment_ref");
      continue;
    }
    theirRefs.add(o.payment_ref);
    const mine = ourByRef.get(o.payment_ref);
    if (!mine) {
      const waiting = await db.prepare(`SELECT 1 AS x FROM inbound_events WHERE type = 'payment.succeeded' AND status = 'pending' AND json_extract(data, '$.payment_ref') = ?`).bind(o.payment_ref).first();
      if (!waiting) add("payment.succeeded", o.payment_ref, o);
    } else if (mine.amount_satang !== o.amount_ex_vat_satang) {
      mismatches.push(`${o.payment_ref}: Raanny ${mine.amount_satang} Bisedd ${String(o.amount_ex_vat_satang)}`);
    }
  }
  for (const s of ours) {
    if (s.livemode === 1 && !theirRefs.has(s.payment_ref)) mismatches.push(`${s.payment_ref}: not in Bisedd's list`);
  }

  const { results: ourRefunds } = await db
    .prepare(`SELECT refund_ref, amount_satang FROM refunds WHERE refund_date = ?`)
    .bind(day)
    .all<{ refund_ref: string; amount_satang: number }>();
  const ourRefundByRef = new Map(ourRefunds.map((r) => [r.refund_ref, r]));
  for (const r of lists.refunds) {
    const o = r as Record<string, unknown>;
    if (!isRef(o?.refund_ref, "rf")) {
      mismatches.push("refund without a valid refund_ref");
      continue;
    }
    const mine = ourRefundByRef.get(o.refund_ref);
    if (!mine) {
      const waiting = await db.prepare(`SELECT 1 AS x FROM inbound_events WHERE type = 'payment.refunded' AND status = 'pending' AND json_extract(data, '$.refund_ref') = ?`).bind(o.refund_ref).first();
      if (!waiting) add("payment.refunded", o.refund_ref, o);
    } else if (mine.amount_satang !== o.amount_ex_vat_satang) {
      mismatches.push(`${o.refund_ref}: Raanny ${mine.amount_satang} Bisedd ${String(o.amount_ex_vat_satang)}`);
    }
  }

  const status = mismatches.length ? "mismatch" : "ok";
  inserts.push(
    db
      .prepare(`INSERT INTO reconcile_runs (day, at, status, remote_payments, remote_refunds, added, detail) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(day, now, status, lists.payments.length, lists.refunds.length, inserts.length, JSON.stringify({ mismatches: mismatches.slice(0, 50) })),
  );
  await db.batch(inserts);
  return { status, added: inserts.length - 1, mismatches };
}

/** A failed nightly check (Bisedd did not answer, no key): kept so admins see it (FR-R56). */
export async function recordReconcileError(db: D1Database, actor: Actor, day: string, error: string, now: number = Date.now()): Promise<void> {
  requireSystem(actor);
  await db
    .prepare(`INSERT INTO reconcile_runs (day, at, status, detail) VALUES (?, ?, 'error', ?)`)
    .bind(day, now, JSON.stringify({ error: error.slice(0, 300) }))
    .run();
}

// ---------------------------------------------------------------------------------------------------------------
// FR-R40–R42: what a partner sees (never a customer's name, never anyone else's numbers)
// ---------------------------------------------------------------------------------------------------------------

export type FunnelRow = {
  day: string;
  /** link id, '' = main page, '#code' = typed/spoken code (FR-R41), '#self' = own business (FR-R20) */
  key: string;
  clicks: number;
  unique_clicks: number;
  signups: number;
  first_purchases: number;
  sales_satang: number;
  refunds_satang: number;
  /** R3: each paid sale's share of its close, (amount − refunds) × rate rounded down — an estimate per link */
  commission_satang: number;
};

async function countTestSales(db: D1Database, actor: Actor): Promise<number> {
  return (await getSetting<boolean>(db, actor, "count_test_sales")) === true ? 1 : 0;
}

/** Per Bangkok day and link, between two days inclusive. */
export async function myFunnel(db: D1Database, actor: Actor, from: string, to: string): Promise<FunnelRow[]> {
  const partnerId = requirePartner(actor);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new DbInputError("วันที่ไม่ถูกต้อง");
  const test = await countTestSales(db, actor);
  const live = `(s.livemode = 1 OR ?4 = 1)`;
  // #raanny-stats (KOOL 7 Dec 2569): purchases in other programs (cars-tokens …) are conversions, not Bisedd sales.
  // Counted here as the same steps so /app/stats and my_stats match my_commissions: attributed orders (credited or
  // zero commission; reversed = like a void sale), the first per program customer, refunds on their day, and the
  // commission booked (credited, less clawbacks). Display only: commission itself is computed in programs.ts.
  const PV = `v.partner_id = ?1 AND v.kind = 'order' AND v.status IN ('credited', 'zero')`;
  const PKEY = `CASE WHEN pc.via = 'code' THEN '#code' ELSE coalesce((SELECT k.link_id FROM clicks k WHERE k.id = pc.click_id), '') END`;
  const PJOIN = `LEFT JOIN program_customers pc ON pc.program_id = v.program_id AND pc.customer_ref = v.customer_ref`;
  const [clicks, signups, firsts, sales, refunds, commission, pFirsts, pSales, pRefunds, pCommission] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT day, link_id AS key, clicks, unique_clicks FROM click_daily WHERE partner_id = ?1 AND day BETWEEN ?2 AND ?3`)
      .bind(partnerId, from, to),
    db.prepare(`SELECT c.signup_day AS day, ${KEY_SQL("c")} AS key, count(*) AS n FROM customers c
                WHERE c.partner_id = ?1 AND c.signup_day BETWEEN ?2 AND ?3 GROUP BY 1, 2`).bind(partnerId, from, to),
    db.prepare(`SELECT f.day, f.key, count(*) AS n FROM (
                  SELECT min(s.sale_date) AS day, ${KEY_SQL("c")} AS key FROM sales s JOIN customers c ON c.customer_ref = s.customer_ref
                  WHERE s.partner_id = ?1 AND s.status <> 'void' AND ${live} GROUP BY s.customer_ref) f
                WHERE f.day BETWEEN ?2 AND ?3 GROUP BY 1, 2`).bind(partnerId, from, to, test),
    db.prepare(`SELECT s.sale_date AS day, ${KEY_SQL("c")} AS key, sum(s.amount_satang) AS n FROM sales s
                LEFT JOIN customers c ON c.customer_ref = s.customer_ref
                WHERE s.partner_id = ?1 AND s.sale_date BETWEEN ?2 AND ?3 AND s.status <> 'void' AND ${live} GROUP BY 1, 2`)
      .bind(partnerId, from, to, test),
    db.prepare(`SELECT r.refund_date AS day, ${KEY_SQL("c")} AS key, sum(r.amount_satang) AS n FROM refunds r
                JOIN sales s ON s.id = r.sale_id LEFT JOIN customers c ON c.customer_ref = s.customer_ref
                WHERE r.partner_id = ?1 AND r.refund_date BETWEEN ?2 AND ?3 AND s.status <> 'void' AND ${live} GROUP BY 1, 2`)
      .bind(partnerId, from, to, test),
    db.prepare(`SELECT s.sale_date AS day, ${KEY_SQL("c")} AS key, sum((s.amount_satang - s.refunded_satang) * cr.rate_bp / 10000) AS n
                FROM sales s JOIN commission_runs cr ON cr.id = s.commission_run_id LEFT JOIN customers c ON c.customer_ref = s.customer_ref
                WHERE s.partner_id = ?1 AND s.sale_date BETWEEN ?2 AND ?3 AND s.status = 'commissioned' AND ${live} GROUP BY 1, 2`)
      .bind(partnerId, from, to, test),
    db.prepare(`SELECT f.day, f.key, count(*) AS n FROM (
                  SELECT min(v.occurred_day) AS day, ${PKEY} AS key FROM conversions v ${PJOIN}
                  WHERE ${PV} GROUP BY v.program_id, coalesce(v.customer_ref, v.id)) f
                WHERE f.day BETWEEN ?2 AND ?3 GROUP BY 1, 2`).bind(partnerId, from, to),
    db.prepare(`SELECT v.occurred_day AS day, ${PKEY} AS key, sum(v.amount_satang) AS n FROM conversions v ${PJOIN}
                WHERE ${PV} AND v.occurred_day BETWEEN ?2 AND ?3 GROUP BY 1, 2`).bind(partnerId, from, to),
    db.prepare(`SELECT r.day, r.key, sum(r.n) AS n FROM (
                  SELECT strftime('%Y-%m-%d', (cr.refunded_at + 25200000) / 1000, 'unixepoch') AS day, ${PKEY} AS key, cr.amount_satang AS n
                  FROM conversion_refunds cr JOIN conversions v ON v.id = cr.conversion_id ${PJOIN} WHERE ${PV}) r
                WHERE r.day BETWEEN ?2 AND ?3 GROUP BY 1, 2`).bind(partnerId, from, to),
    db.prepare(`SELECT v.occurred_day AS day, ${PKEY} AS key,
                       sum(v.commission_satang - (SELECT coalesce(sum(cr.clawback_satang), 0) FROM conversion_refunds cr WHERE cr.conversion_id = v.id)) AS n
                FROM conversions v ${PJOIN}
                WHERE ${PV} AND v.status = 'credited' AND v.occurred_day BETWEEN ?2 AND ?3 GROUP BY 1, 2`).bind(partnerId, from, to),
  ]);
  const rows = new Map<string, FunnelRow>();
  const at = (day: unknown, key: unknown) => {
    const k = `${String(day)}|${String(key ?? "")}`;
    let r = rows.get(k);
    if (!r) {
      r = { day: String(day), key: String(key ?? ""), clicks: 0, unique_clicks: 0, signups: 0, first_purchases: 0, sales_satang: 0, refunds_satang: 0, commission_satang: 0 };
      rows.set(k, r);
    }
    return r;
  };
  for (const r of clicks.results) Object.assign(at(r.day, r.key), { clicks: Number(r.clicks), unique_clicks: Number(r.unique_clicks) });
  for (const r of signups.results) at(r.day, r.key).signups = Number(r.n);
  for (const r of firsts.results) at(r.day, r.key).first_purchases = Number(r.n);
  for (const r of sales.results) at(r.day, r.key).sales_satang = Number(r.n);
  for (const r of refunds.results) at(r.day, r.key).refunds_satang = Number(r.n);
  for (const r of commission.results) at(r.day, r.key).commission_satang = Number(r.n);
  for (const r of pFirsts.results) at(r.day, r.key).first_purchases += Number(r.n);
  for (const r of pSales.results) at(r.day, r.key).sales_satang += Number(r.n);
  for (const r of pRefunds.results) at(r.day, r.key).refunds_satang += Number(r.n);
  for (const r of pCommission.results) at(r.day, r.key).commission_satang += Number(r.n);
  return [...rows.values()].sort((a, b) => (a.day === b.day ? a.key.localeCompare(b.key) : a.day.localeCompare(b.day)));
}

export type MyCustomer = {
  /** opaque, used only to mark the customer as the partner's own business */
  customer_ref: string;
  n: number;
  via: "link" | "code";
  link_slug: string | null;
  signup_day: string;
  first_purchase_day: string | null;
  net_sales_satang: number;
  bound_until: number | null;
  is_self: boolean;
};

/** FR-R42: "ลูกค้า #n", newest first. Business names are never shown (no consent in the contract yet). */
export async function myCustomers(db: D1Database, actor: Actor): Promise<MyCustomer[]> {
  const partnerId = requirePartner(actor);
  const test = await countTestSales(db, actor);
  const live = `(s.livemode = 1 OR ?2 = 1)`;
  const { results } = await db
    .prepare(
      `SELECT c.customer_ref, c.via, l.slug AS link_slug, c.signup_day, c.bound_until, c.is_self,
              row_number() OVER (ORDER BY c.signed_up_at, c.customer_ref) AS n,
              (SELECT min(s.sale_date) FROM sales s WHERE s.customer_ref = c.customer_ref AND s.partner_id = ?1 AND s.status <> 'void' AND ${live}) AS first_purchase_day,
              (SELECT coalesce(sum(s.amount_satang - s.refunded_satang), 0) FROM sales s
                WHERE s.customer_ref = c.customer_ref AND s.partner_id = ?1 AND s.status <> 'void' AND ${live}) AS net_sales_satang
       FROM customers c LEFT JOIN links l ON l.id = c.link_id
       WHERE c.partner_id = ?1 ORDER BY n DESC LIMIT 1000`,
    )
    .bind(partnerId, test)
    .all<Omit<MyCustomer, "is_self"> & { is_self: number }>();
  return results.map((r) => ({ ...r, is_self: r.is_self === 1 }));
}

/** FR-R20: the partner says this business is their own (counts the same; marked for reports and tax, Q6). */
export async function markCustomerSelf(db: D1Database, actor: Actor, customerRef: string, now: number = Date.now()): Promise<void> {
  const partnerId = requirePartner(actor);
  const row = await db
    .prepare(`SELECT is_self FROM customers WHERE customer_ref = ? AND partner_id = ?`)
    .bind(customerRef, partnerId)
    .first<{ is_self: number }>();
  if (!row) throw new DbInputError("ไม่พบลูกค้ารายนี้");
  if (row.is_self === 1) return;
  await db.batch([
    db
      .prepare(`UPDATE customers SET is_self = 1, self_marked_by = 'partner', updated_at = ? WHERE customer_ref = ? AND partner_id = ?`)
      .bind(now, customerRef, partnerId),
    auditStatement(db, actor, "customer.self", { table: "customers", id: customerRef }, { by: "partner" }, now),
  ]);
}

// ---------------------------------------------------------------------------------------------------------------
// Staff: is the connection healthy?
// ---------------------------------------------------------------------------------------------------------------

export type BiseddLinkStatus = {
  events: Record<string, number>;
  problems: { event_id: string; type: string; status: string; attempts: number; received_at: number; result: string | null }[];
  reconcile: { day: string; at: number; status: string; remote_payments: number; remote_refunds: number; added: number; detail: string }[];
  unattributed_sales: number;
  unknown_code_customers: number;
  last_event_at: number | null;
};

export async function biseddLinkStatus(db: D1Database, actor: Actor): Promise<BiseddLinkStatus> {
  requireRole(actor, "reviewer");
  const [counts, problems, reconcile, unattributed, unknown, last] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT status, count(*) AS n FROM inbound_events GROUP BY status`),
    db.prepare(`SELECT event_id, type, status, attempts, received_at, result FROM inbound_events
                WHERE status = 'failed' OR (status = 'pending' AND attempts > 0) ORDER BY received_at DESC LIMIT 20`),
    db.prepare(`SELECT day, at, status, remote_payments, remote_refunds, added, detail FROM reconcile_runs ORDER BY at DESC LIMIT 10`),
    db.prepare(`SELECT count(*) AS n FROM sales WHERE status = 'unattributed'`),
    db.prepare(`SELECT count(*) AS n FROM customers WHERE partner_id IS NULL`),
    db.prepare(`SELECT max(received_at) AS n FROM inbound_events WHERE source = 'webhook'`),
  ]);
  return {
    events: Object.fromEntries(counts.results.map((r) => [String(r.status), Number(r.n)])),
    problems: problems.results as BiseddLinkStatus["problems"],
    reconcile: reconcile.results as BiseddLinkStatus["reconcile"],
    unattributed_sales: Number(unattributed.results[0]?.n ?? 0),
    unknown_code_customers: Number(unknown.results[0]?.n ?? 0),
    last_event_at: (last.results[0]?.n as number | null) ?? null,
  };
}
