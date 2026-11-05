import type { D1Database } from "./d1-types";
import { DbInputError, requireRole, type Actor } from "./actor";
import { auditStatement } from "./audit";
import { newId } from "./ids";
import { bkkDate } from "./time";
import { recomputeVerified } from "./verification";

// R5 FR-R46–R48: partners, rule breaches, ledger adjustments, reserved codes and the profit report.
// Every change is audited in the same batch (FR-R54c).

export const VIOLATION_RULES = ["keyword_ads", "spam", "fake_review", "impersonation", "income_claim", "false_feature", "no_disclosure", "other"] as const;

export type PartnerSummary = {
  id: string; display_name: string; type: string; status: string; primary_code: string | null; created_at: number;
  verified_at: number | null; suspended_reason: string | null; balance_satang: number; sales_30d_satang: number; customers: number; violations: number;
};

export async function listPartners(db: D1Database, actor: Actor, now: number = Date.now()): Promise<PartnerSummary[]> {
  requireRole(actor, "reviewer");
  const since = bkkDate(now - 29 * 86_400_000);
  const { results } = await db
    .prepare(
      `SELECT p.id, p.display_name, p.type, p.status, p.created_at, p.verified_at, p.suspended_reason,
              (SELECT code FROM referral_codes c WHERE c.partner_id = p.id AND c.is_primary = 1) AS primary_code,
              (SELECT coalesce(sum(amount_satang), 0) FROM ledger_entries l WHERE l.partner_id = p.id) AS balance_satang,
              (SELECT coalesce(sum(amount_satang - refunded_satang), 0) FROM sales s WHERE s.partner_id = p.id AND s.sale_date >= ? AND s.status <> 'void' AND s.livemode = 1) AS sales_30d_satang,
              (SELECT count(*) FROM customers c WHERE c.partner_id = p.id) AS customers,
              (SELECT count(*) FROM violations v WHERE v.partner_id = p.id) AS violations
       FROM partners p ORDER BY p.created_at DESC LIMIT 500`,
    )
    .bind(since)
    .all<PartnerSummary>();
  return results;
}

function cleanNote(note: string): string {
  const t = note.replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, 500);
  if (t.length < 3) throw new DbInputError("ใส่เหตุผล");
  return t;
}

function cleanUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const u = url.trim();
  if (!/^https:\/\/[^\s]{3,490}$/.test(u)) throw new DbInputError("ลิงก์ต้องขึ้นต้นด้วย https://");
  return u;
}

/** FR-R46: ask the partner to fix something (no status change). */
export async function requestFix(db: D1Database, actor: Actor, partnerId: string, input: { rule: string; url?: string | null; note: string }, now: number = Date.now()): Promise<void> {
  requireRole(actor, "reviewer");
  if (!(VIOLATION_RULES as readonly string[]).includes(input.rule)) throw new DbInputError("เลือกกติกาที่ผิด");
  const id = newId("v");
  const note = cleanNote(input.note);
  await db.batch([
    db.prepare(`INSERT INTO violations (id, partner_id, url, rule, action, note, decided_by, created_at) VALUES (?, ?, ?, ?, 'fix_requested', ?, ?, ?)`)
      .bind(id, partnerId, cleanUrl(input.url), input.rule, note, actor.kind === "staff" ? actor.email : null, now),
    auditStatement(db, actor, "partner.fix_requested", { table: "partners", id: partnerId }, { rule: input.rule, violation: id }, now),
  ]);
}

/**
 * FR-R46: suspend. New commission stops (closes skip the partner), unpaid commission waits (no pay run includes a
 * suspended partner), their codes stop resolving on the landing page, and IC-02 answers active: false.
 */
export async function suspendPartner(db: D1Database, actor: Actor, partnerId: string, input: { rule: string; url?: string | null; note: string }, now: number = Date.now()): Promise<void> {
  requireRole(actor, "admin");
  if (!(VIOLATION_RULES as readonly string[]).includes(input.rule)) throw new DbInputError("เลือกกติกาที่ผิด");
  const p = await db.prepare(`SELECT status FROM partners WHERE id = ?`).bind(partnerId).first<{ status: string }>();
  if (!p) throw new DbInputError("ไม่พบพาร์ทเนอร์");
  if (p.status === "suspended" || p.status === "closed") throw new DbInputError("พาร์ทเนอร์นี้ถูกระงับหรือปิดอยู่แล้ว");
  const note = cleanNote(input.note);
  const id = newId("v");
  await db.batch([
    db.prepare(`UPDATE partners SET status = 'suspended', suspended_reason = ?, updated_at = ? WHERE id = ?`).bind(note, now, partnerId),
    db.prepare(`INSERT INTO violations (id, partner_id, url, rule, action, note, decided_by, created_at) VALUES (?, ?, ?, ?, 'suspended', ?, ?, ?)`)
      .bind(id, partnerId, cleanUrl(input.url), input.rule, note, actor.kind === "staff" ? actor.email : null, now),
    auditStatement(db, actor, "partner.suspend", { table: "partners", id: partnerId }, { from: p.status, rule: input.rule, violation: id }, now),
  ]);
}

export async function restorePartner(db: D1Database, actor: Actor, partnerId: string, note: string, now: number = Date.now()): Promise<void> {
  requireRole(actor, "admin");
  const p = await db.prepare(`SELECT status FROM partners WHERE id = ?`).bind(partnerId).first<{ status: string }>();
  if (!p || p.status !== "suspended") throw new DbInputError("พาร์ทเนอร์นี้ไม่ได้ถูกระงับ");
  const text = cleanNote(note);
  await db.batch([
    db.prepare(`UPDATE partners SET status = 'active', suspended_reason = NULL, updated_at = ? WHERE id = ?`).bind(now, partnerId),
    ...recomputeVerified(db, partnerId, now),
    db.prepare(`INSERT INTO violations (id, partner_id, rule, action, note, decided_by, created_at) VALUES (?, ?, 'other', 'restored', ?, ?, ?)`)
      .bind(newId("v"), partnerId, text, actor.kind === "staff" ? actor.email : null, now),
    auditStatement(db, actor, "partner.restore", { table: "partners", id: partnerId }, { note: text }, now),
  ]);
}

/** FR-R30: corrections are new ledger rows with a reason, never edits. */
export async function addAdjustment(db: D1Database, actor: Actor, partnerId: string, amountSatang: number, note: string, now: number = Date.now()): Promise<string> {
  requireRole(actor, "admin");
  if (!Number.isSafeInteger(amountSatang) || amountSatang === 0 || Math.abs(amountSatang) > 100_000_000) throw new DbInputError("ยอดปรับต้องเป็นสตางค์ ไม่เป็น 0");
  const text = cleanNote(note);
  if (!(await db.prepare(`SELECT 1 AS x FROM partners WHERE id = ?`).bind(partnerId).first())) throw new DbInputError("ไม่พบพาร์ทเนอร์");
  const ref = newId("adj");
  await db.batch([
    db.prepare(`INSERT INTO ledger_entries (id, partner_id, kind, amount_satang, entry_date, ref_table, ref_id, note, created_by, created_at) VALUES (?, ?, 'adjustment', ?, ?, 'adjustments', ?, ?, ?, ?)`)
      .bind(newId("le"), partnerId, amountSatang, bkkDate(now), ref, text, actor.kind === "staff" ? actor.email : null, now),
    auditStatement(db, actor, "ledger.adjust", { table: "partners", id: partnerId }, { amount_satang: amountSatang, note: text, ref }, now),
  ]);
  return ref;
}

/** FR-R11/R47: words nobody may take as a code. */
/**
 * brand-06: partners whose balance has stayed below zero for more than `negative_alert_days` (refunds after payout
 * that new commission has not covered). Shown to the admin; nothing is collected from the partner.
 */
export async function longNegativeBalances(
  db: D1Database, actor: Actor, alertDays: number, now: number = Date.now(),
): Promise<{ partner_id: string; display_name: string; balance_satang: number; negative_since: string }[]> {
  requireRole(actor, "admin");
  const { results: neg } = await db
    .prepare(`SELECT l.partner_id, p.display_name, sum(l.amount_satang) AS balance FROM ledger_entries l JOIN partners p ON p.id = l.partner_id GROUP BY l.partner_id HAVING sum(l.amount_satang) < 0`)
    .all<{ partner_id: string; display_name: string; balance: number }>();
  const out: { partner_id: string; display_name: string; balance_satang: number; negative_since: string }[] = [];
  const today = bkkDate(now);
  for (const p of neg) {
    const { results } = await db
      .prepare(`SELECT entry_date, amount_satang FROM ledger_entries WHERE partner_id = ? ORDER BY entry_date, created_at`)
      .bind(p.partner_id)
      .all<{ entry_date: string; amount_satang: number }>();
    let sum = 0;
    let since = "";
    for (const e of results) {
      const was = sum;
      sum += e.amount_satang;
      if (sum < 0 && was >= 0) since = e.entry_date;
    }
    const days = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${since}T00:00:00Z`)) / 86_400_000;
    if (since && days > alertDays) out.push({ partner_id: p.partner_id, display_name: p.display_name, balance_satang: p.balance, negative_since: since });
  }
  return out;
}

export async function addReservedCode(db: D1Database, actor: Actor, code: string, reason: string, now: number = Date.now()): Promise<void> {
  requireRole(actor, "admin");
  const c = code.trim().toUpperCase();
  if (!/^[A-Z0-9]{3,16}$/.test(c)) throw new DbInputError("คำสงวนเป็น A–Z 0–9 ยาว 3–16 ตัว");
  const r = reason.trim().slice(0, 40) || "admin";
  await db.batch([
    db.prepare(`INSERT INTO reserved_codes (code, reason) VALUES (?, ?) ON CONFLICT (code) DO NOTHING`).bind(c, r),
    auditStatement(db, actor, "reserved_code.add", { table: "reserved_codes", id: c }, { reason: r }, now),
  ]);
}

// ---------------------------------------------------------------------------------------------------------------
// FR-R48: profit per partner and per day (from the ledger, so it matches the books)
// ---------------------------------------------------------------------------------------------------------------

export type ProfitRow = {
  partner_id: string; display_name: string;
  sales_satang: number; self_sales_satang: number; commission_satang: number; clawback_satang: number; adjustment_satang: number; paid_satang: number;
};
export type DailyRow = { day: string; sales_satang: number; commission_satang: number; clawback_satang: number; paid_satang: number };

export async function profitReport(db: D1Database, actor: Actor, from: string, to: string): Promise<{ partners: ProfitRow[]; days: DailyRow[] }> {
  requireRole(actor, "admin");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new DbInputError("วันที่ไม่ถูกต้อง");
  const [sales, ledger, salesDay, ledgerDay] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT s.partner_id, sum(s.amount_satang - s.refunded_satang) AS total,
                       sum(CASE WHEN c.is_self = 1 THEN s.amount_satang - s.refunded_satang ELSE 0 END) AS self
                FROM sales s LEFT JOIN customers c ON c.customer_ref = s.customer_ref
                WHERE s.partner_id IS NOT NULL AND s.status <> 'void' AND s.livemode = 1 AND s.sale_date BETWEEN ?1 AND ?2 GROUP BY 1`).bind(from, to),
    db.prepare(`SELECT partner_id, kind, sum(amount_satang) AS n FROM ledger_entries WHERE entry_date BETWEEN ?1 AND ?2 GROUP BY 1, 2`).bind(from, to),
    db.prepare(`SELECT sale_date AS day, sum(amount_satang - refunded_satang) AS n FROM sales
                WHERE partner_id IS NOT NULL AND status <> 'void' AND livemode = 1 AND sale_date BETWEEN ?1 AND ?2 GROUP BY 1`).bind(from, to),
    db.prepare(`SELECT entry_date AS day, kind, sum(amount_satang) AS n FROM ledger_entries WHERE entry_date BETWEEN ?1 AND ?2 GROUP BY 1, 2`).bind(from, to),
  ]);
  const names = await db.prepare(`SELECT id, display_name FROM partners`).all<{ id: string; display_name: string }>();
  const nameOf = new Map(names.results.map((r) => [r.id, r.display_name]));
  const rows = new Map<string, ProfitRow>();
  const row = (id: string) => {
    let r = rows.get(id);
    if (!r) rows.set(id, (r = { partner_id: id, display_name: nameOf.get(id) ?? id, sales_satang: 0, self_sales_satang: 0, commission_satang: 0, clawback_satang: 0, adjustment_satang: 0, paid_satang: 0 }));
    return r;
  };
  for (const s of sales.results) Object.assign(row(String(s.partner_id)), { sales_satang: Number(s.total), self_sales_satang: Number(s.self) });
  for (const l of ledger.results) {
    const r = row(String(l.partner_id));
    const n = Number(l.n);
    if (l.kind === "commission") r.commission_satang = n;
    else if (l.kind === "clawback") r.clawback_satang = -n;
    else if (l.kind === "adjustment") r.adjustment_satang = n;
    else if (l.kind === "payout") r.paid_satang = -n;
  }
  const days = new Map<string, DailyRow>();
  const day = (d: string) => {
    let r = days.get(d);
    if (!r) days.set(d, (r = { day: d, sales_satang: 0, commission_satang: 0, clawback_satang: 0, paid_satang: 0 }));
    return r;
  };
  for (const s of salesDay.results) day(String(s.day)).sales_satang = Number(s.n);
  for (const l of ledgerDay.results) {
    const r = day(String(l.day));
    const n = Number(l.n);
    if (l.kind === "commission") r.commission_satang = n;
    else if (l.kind === "clawback") r.clawback_satang = -n;
    else if (l.kind === "payout") r.paid_satang = -n;
  }
  return {
    partners: [...rows.values()].sort((a, b) => b.commission_satang - a.commission_satang || b.sales_satang - a.sales_satang),
    days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
  };
}
