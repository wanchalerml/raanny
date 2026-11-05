import type { D1Database, D1PreparedStatement } from "./d1-types";
import { DbAuthError, DbInputError, hasRole, requirePartner, requireRole, type Actor } from "./actor";
import { auditStatement } from "./audit";
import { decryptField, type DataKeys } from "./crypto";
import { newId } from "./ids";
import { bkkDate } from "./time";
import { BANKS } from "./verification";

// R4 part 2: pay runs (docs/SPEC.md FR-R30–R37, IC-05, IC-06). Kelvin 5 Nov 2569: the payout rules are Raanny's;
// Bisedd prices (withholding tax / VAT) and issues the 50 ทวิ for what Raanny sends.
// Defaults while questions are open: Q6 own-purchase commission is paid like any commission · Q7 round down ·
// Q8 VAT-registered partners wait (not in pay runs) · Q9 no transfer fee taken · brand-06 refunds after payout are
// taken from the next run (the balance can go below zero and is only paid once it is above zero again).

function requireSystem(actor: Actor): void {
  if (actor.kind !== "system") throw new DbAuthError("requires a system job");
}

/** FR-R32: a pay run is made from 06:00 Bangkok of the pay day. */
export const PAY_RUN_HOUR_BKK = 6;

const OPEN_ITEM = `('draft', 'priced', 'approved')`;

// ---------------------------------------------------------------------------------------------------------------
// FR-R27: releasing a held close
// ---------------------------------------------------------------------------------------------------------------

export async function releaseHeldRun(db: D1Database, actor: Actor, runId: string, note: string, now: number = Date.now()): Promise<void> {
  requireRole(actor, "reviewer");
  const text = note.trim().slice(0, 300);
  if (text.length < 3) throw new DbInputError("ใส่เหตุผลที่ปล่อยยอด");
  const row = await db.prepare(`SELECT partner_id FROM commission_runs WHERE id = ? AND held_reason IS NOT NULL AND released_at IS NULL`).bind(runId).first<{ partner_id: string }>();
  if (!row) throw new DbInputError("ไม่พบยอดที่พักไว้");
  await db.batch([
    db.prepare(`UPDATE commission_runs SET released_by = ?, released_at = ? WHERE id = ? AND released_at IS NULL`).bind(actor.kind === "staff" ? actor.email : null, now, runId),
    auditStatement(db, actor, "commission.release", { table: "commission_runs", id: runId }, { partner_id: row.partner_id, note: text }, now),
  ]);
}

// ---------------------------------------------------------------------------------------------------------------
// FR-R31: making the run
// ---------------------------------------------------------------------------------------------------------------

export type MadeBatch = { id: string; items: number; gross_satang: number; waiting_vat: number } | null;

/**
 * The run of `payDate`: verified partners with a positive balance, an approved identity check and bank account,
 * no held close waiting for a person, and no line still open in another run. Making it again returns null.
 */
export async function createPayoutBatch(db: D1Database, actor: Actor, payDate: string, now: number = Date.now()): Promise<MadeBatch> {
  requireSystem(actor);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(payDate)) throw new DbInputError("pay date must be YYYY-MM-DD");
  if (await db.prepare(`SELECT 1 AS x FROM payout_batches WHERE pay_date = ?`).bind(payDate).first()) return null;
  // the closes before the pay day come first, so yesterday's commission is in today's run
  if (await db.prepare(`SELECT 1 AS x FROM close_days WHERE status = 'open' AND day < ?`).bind(payDate).first()) return null;
  const { results } = await db
    .prepare(
      `SELECT p.id AS partner_id, p.type, k.id AS kyc_id, k.legal_name, k.vat_registered, b.id AS bank_id,
              (SELECT coalesce(sum(amount_satang), 0) FROM ledger_entries l WHERE l.partner_id = p.id) AS balance
       FROM partners p
       JOIN partner_kyc k ON k.id = (SELECT id FROM partner_kyc WHERE partner_id = p.id AND status <> 'replaced' ORDER BY submitted_at DESC LIMIT 1)
       JOIN partner_bank_accounts b ON b.id = (SELECT id FROM partner_bank_accounts WHERE partner_id = p.id AND status <> 'replaced' ORDER BY submitted_at DESC LIMIT 1)
       WHERE p.status = 'verified' AND k.status = 'approved' AND b.status = 'approved'
         AND NOT EXISTS (SELECT 1 FROM commission_runs r WHERE r.partner_id = p.id AND r.held_reason IS NOT NULL AND r.released_at IS NULL)
         AND NOT EXISTS (SELECT 1 FROM payout_items i WHERE i.partner_id = p.id AND i.status IN ${OPEN_ITEM})
       ORDER BY p.id`,
    )
    .all<{ partner_id: string; type: "individual" | "juristic"; kyc_id: string; legal_name: string; vat_registered: number; bank_id: string; balance: number }>();
  const payable = results.filter((r) => r.balance > 0 && r.vat_registered === 0);
  const waitingVat = results.filter((r) => r.balance > 0 && r.vat_registered === 1).length;
  if (!payable.length) return { id: "", items: 0, gross_satang: 0, waiting_vat: waitingVat };
  const id = newId("pb");
  const gross = payable.reduce((n, r) => n + r.balance, 0);
  await db.batch([
    db.prepare(`INSERT INTO payout_batches (id, pay_date, gross_satang, created_at) VALUES (?, ?, ?, ?)`).bind(id, payDate, gross, now),
    ...payable.map((r) =>
      db
        .prepare(
          `INSERT INTO payout_items (id, batch_id, partner_id, kyc_id, bank_account_id, payee_name, payee_type, gross_satang, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(newId("pi"), id, r.partner_id, r.kyc_id, r.bank_id, r.legal_name, r.type, r.balance, now, now),
    ),
    auditStatement(db, actor, "payout.batch_create", { table: "payout_batches", id }, { pay_date: payDate, items: payable.length, gross_satang: gross, waiting_vat: waitingVat }, now),
  ]);
  return { id, items: payable.length, gross_satang: gross, waiting_vat: waitingVat };
}

// ---------------------------------------------------------------------------------------------------------------
// IC-05: pricing by Bisedd
// ---------------------------------------------------------------------------------------------------------------

export type PriceRequest = {
  batch_id: string;
  pay_date: string;
  items: {
    item_id: string;
    payee: { type: string; legal_name: string; tax_id: string; branch_code: string | null; address: string; vat_registered: boolean };
    gross_satang: number;
  }[];
};

/** Draft runs waiting for Bisedd's prices, with the payee details IC-05 needs (tax ID decrypted only here). */
export async function draftBatchesToPrice(db: D1Database, actor: Actor, dataKeys: DataKeys): Promise<PriceRequest[]> {
  requireSystem(actor);
  const { results: batches } = await db.prepare(`SELECT id, pay_date FROM payout_batches WHERE status = 'draft' ORDER BY pay_date LIMIT 3`).all<{ id: string; pay_date: string }>();
  const out: PriceRequest[] = [];
  for (const b of batches) {
    const { results: items } = await db
      .prepare(
        `SELECT i.id, i.payee_type, i.payee_name, i.gross_satang, k.tax_id_enc, k.branch_code, k.address, k.vat_registered
         FROM payout_items i JOIN partner_kyc k ON k.id = i.kyc_id WHERE i.batch_id = ? AND i.status = 'draft' ORDER BY i.id`,
      )
      .bind(b.id)
      .all<{ id: string; payee_type: string; payee_name: string; gross_satang: number; tax_id_enc: string; branch_code: string | null; address: string; vat_registered: number }>();
    out.push({
      batch_id: b.id, pay_date: b.pay_date,
      items: await Promise.all(items.map(async (i) => ({
        item_id: i.id,
        payee: { type: i.payee_type, legal_name: i.payee_name, tax_id: await decryptField(dataKeys, i.tax_id_enc), branch_code: i.branch_code, address: i.address, vat_registered: i.vat_registered === 1 },
        gross_satang: i.gross_satang,
      }))),
    });
  }
  return out;
}

type PricedLine = { item_id: string; expense_ref: string; wht_rate_bp: number; wht_satang: number; vat_satang: number; net_satang: number };

/** Checks Bisedd's answer to IC-05 line by line (net = gross − withholding + VAT) before anything is stored. */
export function pricingProblems(req: PriceRequest, answer: unknown): string | null {
  const lines = (Array.isArray(answer) ? answer : (answer as { items?: unknown })?.items) as unknown;
  if (!Array.isArray(lines)) return "answer has no items";
  const byId = new Map(req.items.map((i) => [i.item_id, i]));
  if (lines.length !== req.items.length) return `expected ${req.items.length} items, got ${lines.length}`;
  const int = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  for (const l of lines as Record<string, unknown>[]) {
    const item = byId.get(String(l?.item_id));
    if (!item) return `unknown item ${String(l?.item_id)}`;
    if (typeof l.expense_ref !== "string" || !l.expense_ref || l.expense_ref.length > 64) return `${item.item_id}: expense_ref`;
    // B2: for individuals Bisedd withholds on the year to date, so wht_rate_bp (= wht / gross) need not be whole
    const rate = l.wht_rate_bp;
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate < 0 || rate > 10_000 || !int(l.wht_satang) || !int(l.vat_satang) || !int(l.net_satang)) return `${item.item_id}: amounts`;
    if ((l.net_satang as number) !== item.gross_satang - (l.wht_satang as number) + (l.vat_satang as number)) return `${item.item_id}: net ≠ gross − wht + vat`;
    if ((l.wht_satang as number) > item.gross_satang) return `${item.item_id}: withholding above gross`;
    byId.delete(item.item_id);
  }
  return null;
}

export async function applyPricing(db: D1Database, actor: Actor, req: PriceRequest, answer: unknown, now: number = Date.now()): Promise<string | null> {
  requireSystem(actor);
  const problem = pricingProblems(req, answer);
  if (problem) {
    await db.prepare(`UPDATE payout_batches SET price_error = ? WHERE id = ? AND status = 'draft'`).bind(problem.slice(0, 300), req.batch_id).run();
    return problem;
  }
  const lines = ((Array.isArray(answer) ? answer : (answer as { items: unknown[] }).items) as PricedLine[]);
  const sum = (k: keyof PricedLine) => lines.reduce((n, l) => n + (l[k] as number), 0);
  await db.batch([
    ...lines.map((l) =>
      db
        .prepare(`UPDATE payout_items SET status = 'priced', expense_ref = ?, wht_rate_bp = ?, wht_satang = ?, vat_satang = ?, net_satang = ?, updated_at = ? WHERE id = ? AND batch_id = ? AND status = 'draft'`)
        .bind(l.expense_ref, Math.round(l.wht_rate_bp), l.wht_satang, l.vat_satang, l.net_satang, now, l.item_id, req.batch_id),
    ),
    db
      .prepare(`UPDATE payout_batches SET status = 'priced', wht_satang = ?, vat_satang = ?, net_satang = ?, price_error = NULL, priced_at = ? WHERE id = ? AND status = 'draft'`)
      .bind(sum("wht_satang"), sum("vat_satang"), sum("net_satang"), now, req.batch_id),
    auditStatement(db, actor, "payout.batch_priced", { table: "payout_batches", id: req.batch_id }, { wht: sum("wht_satang"), vat: sum("vat_satang"), net: sum("net_satang") }, now),
  ]);
  return null;
}

/** A price failure (Bisedd did not answer, no key) is kept on the run for the admin page. */
export async function recordPriceError(db: D1Database, actor: Actor, batchId: string, error: string): Promise<void> {
  requireSystem(actor);
  await db.prepare(`UPDATE payout_batches SET price_error = ? WHERE id = ? AND status = 'draft'`).bind(error.slice(0, 300), batchId).run();
}

// ---------------------------------------------------------------------------------------------------------------
// FR-R33: approval, transfer file, recording the transfer
// ---------------------------------------------------------------------------------------------------------------

/** The approver confirms the total they saw; nobody approves a run that pays themselves. */
export async function approveBatch(db: D1Database, actor: Actor, batchId: string, confirmNetSatang: number, now: number = Date.now()): Promise<void> {
  requireRole(actor, "payout_approver");
  const b = await db.prepare(`SELECT status, net_satang FROM payout_batches WHERE id = ?`).bind(batchId).first<{ status: string; net_satang: number }>();
  if (!b || b.status !== "priced") throw new DbInputError("รอบนี้ยังอนุมัติไม่ได้ (ต้องได้ยอดภาษีจาก Bisedd ก่อน)");
  if (b.net_satang !== confirmNetSatang) throw new DbInputError("ยอดรวมเปลี่ยนไปจากที่เห็น โหลดหน้าใหม่แล้วตรวจอีกครั้ง");
  if (actor.kind === "staff") {
    const own = await db
      .prepare(`SELECT 1 AS x FROM payout_items i JOIN partners p ON p.id = i.partner_id WHERE i.batch_id = ? AND i.status = 'priced' AND p.user_id = ?`)
      .bind(batchId, actor.userId)
      .first();
    if (own) throw new DbInputError("รอบนี้มีรายการจ่ายให้คุณเอง ให้ผู้อนุมัติคนอื่นอนุมัติ (FR-R33)");
  }
  await db.batch([
    db.prepare(`UPDATE payout_items SET status = 'approved', updated_at = ? WHERE batch_id = ? AND status = 'priced'`).bind(now, batchId),
    db.prepare(`UPDATE payout_batches SET status = 'approved', approved_by = ?, approved_at = ? WHERE id = ? AND status = 'priced'`).bind(actor.kind === "staff" ? actor.email : null, now, batchId),
    auditStatement(db, actor, "payout.batch_approve", { table: "payout_batches", id: batchId }, { net_satang: b.net_satang }, now),
  ]);
}

/** FR-R34: a CSV to transfer from RREVX's bank (full account numbers: payout approvers only, audited). */
export async function transferCsv(db: D1Database, actor: Actor, batchId: string, dataKeys: DataKeys | null, now: number = Date.now()): Promise<string> {
  requireRole(actor, "payout_approver");
  if (!dataKeys) throw new DbInputError("ยังไม่ได้ตั้งค่าคีย์เข้ารหัส");
  const { results } = await db
    .prepare(
      `SELECT i.id, i.payee_name, i.net_satang, b.bank_code, b.account_name, b.account_no_enc
       FROM payout_items i JOIN partner_bank_accounts b ON b.id = i.bank_account_id
       WHERE i.batch_id = ? AND i.status = 'approved' ORDER BY i.payee_name`,
    )
    .bind(batchId)
    .all<{ id: string; payee_name: string; net_satang: number; bank_code: string; account_name: string; account_no_enc: string }>();
  const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = ["item_id,payee_name,bank_code,bank_name,account_no,account_name,amount_baht"];
  for (const r of results) {
    lines.push([r.id, cell(r.payee_name), r.bank_code, cell(BANKS[r.bank_code] ?? ""), await decryptField(dataKeys, r.account_no_enc), cell(r.account_name),
      `${Math.floor(r.net_satang / 100)}.${String(r.net_satang % 100).padStart(2, "0")}`].join(","));
  }
  await auditStatement(db, actor, "payout.transfer_file", { table: "payout_batches", id: batchId }, { items: results.length }, now).run();
  return "﻿" + lines.join("\r\n") + "\r\n";
}

function finishBatchIfDone(db: D1Database, batchId: string): D1PreparedStatement {
  return db.prepare(
    `UPDATE payout_batches SET status = 'done' WHERE id = ?1 AND status = 'approved'
       AND NOT EXISTS (SELECT 1 FROM payout_items WHERE batch_id = ?1 AND status IN ${OPEN_ITEM})`,
  ).bind(batchId);
}

/** After transferring by hand from RREVX's account: record it; Bisedd is told by the cron (IC-06). */
export async function markItemPaid(db: D1Database, actor: Actor, itemId: string, input: { bankRef: string; paidAt?: number }, now: number = Date.now()): Promise<void> {
  requireRole(actor, "payout_approver");
  const bankRef = input.bankRef.trim().slice(0, 64);
  if (bankRef.length < 3) throw new DbInputError("ใส่เลขอ้างอิงการโอนจากธนาคาร");
  const it = await db.prepare(`SELECT batch_id, partner_id, gross_satang, net_satang, status FROM payout_items WHERE id = ?`).bind(itemId)
    .first<{ batch_id: string; partner_id: string; gross_satang: number; net_satang: number; status: string }>();
  if (!it || it.status !== "approved") throw new DbInputError("รายการนี้ยังไม่ได้อนุมัติ หรือบันทึกไปแล้ว");
  const paidAt = input.paidAt ?? now;
  await db.batch([
    db.prepare(`UPDATE payout_items SET status = 'paid', paid_at = ?, bank_ref = ?, bisedd_sync = 'paid_pending', updated_at = ? WHERE id = ? AND status = 'approved'`).bind(paidAt, bankRef, now, itemId),
    // FR-R30: the partner earned gross; the tax withheld goes to the Revenue Department on their behalf.
    db
      .prepare(
        `INSERT INTO ledger_entries (id, partner_id, kind, amount_satang, entry_date, ref_table, ref_id, note, created_by, created_at)
         SELECT ?, ?, 'payout', ?, ?, 'payout_items', ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM payout_items WHERE id = ? AND status = 'paid' AND bank_ref = ?)
         ON CONFLICT (kind, ref_table, ref_id) DO NOTHING`,
      )
      .bind(newId("le"), it.partner_id, -it.gross_satang, bkkDate(paidAt), itemId, `transfer ${bankRef} net ${it.net_satang}`, actor.kind === "staff" ? actor.email : null, now, itemId, bankRef),
    finishBatchIfDone(db, it.batch_id),
    auditStatement(db, actor, "payout.item_paid", { table: "payout_items", id: itemId }, { bank_ref: bankRef, gross: it.gross_satang, net: it.net_satang }, now),
  ]);
}

/** The bank returned it, or it is taken out before payment: nothing is booked; Bisedd voids its expense (IC-06). */
export async function voidItem(db: D1Database, actor: Actor, itemId: string, reason: string, now: number = Date.now()): Promise<void> {
  requireRole(actor, "payout_approver");
  const text = reason.trim().slice(0, 300);
  if (text.length < 3) throw new DbInputError("ใส่เหตุผล");
  const it = await db.prepare(`SELECT batch_id, status, expense_ref FROM payout_items WHERE id = ?`).bind(itemId).first<{ batch_id: string; status: string; expense_ref: string | null }>();
  if (!it || !["draft", "priced", "approved"].includes(it.status)) throw new DbInputError("ยกเลิกรายการนี้ไม่ได้");
  const status = it.status === "approved" ? "failed" : "void";
  await db.batch([
    db.prepare(`UPDATE payout_items SET status = ?, failed_reason = ?, bisedd_sync = CASE WHEN expense_ref IS NULL THEN NULL ELSE 'void_pending' END, updated_at = ? WHERE id = ?`).bind(status, text, now, itemId),
    // a run whose lines all left before pricing/approval is cancelled
    db.prepare(`UPDATE payout_batches SET status = 'cancelled' WHERE id = ?1 AND status IN ('draft', 'priced') AND NOT EXISTS (SELECT 1 FROM payout_items WHERE batch_id = ?1 AND status IN ${OPEN_ITEM})`).bind(it.batch_id),
    finishBatchIfDone(db, it.batch_id),
    auditStatement(db, actor, `payout.item_${status}`, { table: "payout_items", id: itemId }, { reason: text }, now),
  ]);
}

// ---------------------------------------------------------------------------------------------------------------
// IC-06 sync and payout.wht_issued
// ---------------------------------------------------------------------------------------------------------------

export type SyncJob = { item_id: string; action: "paid" | "void"; paid_at: string | null; bank_ref: string | null; amount_satang: number | null };

export async function pendingBiseddSync(db: D1Database, actor: Actor, limit = 10): Promise<SyncJob[]> {
  requireSystem(actor);
  const { results } = await db
    .prepare(`SELECT id, bisedd_sync, paid_at, bank_ref, net_satang FROM payout_items WHERE bisedd_sync IN ('paid_pending', 'void_pending') ORDER BY updated_at LIMIT ?`)
    .bind(limit)
    .all<{ id: string; bisedd_sync: string; paid_at: number | null; bank_ref: string | null; net_satang: number | null }>();
  return results.map((r) => ({
    item_id: r.id, action: r.bisedd_sync === "paid_pending" ? "paid" : "void",
    paid_at: r.paid_at ? new Date(r.paid_at + 7 * 3_600_000).toISOString().slice(0, 19) + "+07:00" : null,
    bank_ref: r.bank_ref, amount_satang: r.net_satang,
  }));
}

export async function markSynced(db: D1Database, actor: Actor, itemId: string, error: string | null): Promise<void> {
  requireSystem(actor);
  await db
    .prepare(`UPDATE payout_items SET bisedd_sync = CASE WHEN ? IS NULL THEN 'done' ELSE bisedd_sync END, sync_error = ? WHERE id = ?`)
    .bind(error, error ? error.slice(0, 300) : null, itemId)
    .run();
}

/** payout.wht_issued (IC-03): the 50 ทวิ for a paid line. Returns false when the line is unknown. */
export async function recordWhtIssued(db: D1Database, actor: Actor, d: Record<string, unknown>, issuedAt: number, now: number = Date.now()): Promise<boolean> {
  if (actor.kind !== "system") throw new DbAuthError("requires a system job");
  const item = typeof d.item_id === "string" ? d.item_id : "";
  const res = await db
    .prepare(`UPDATE payout_items SET wht_cert_no = ?, wht_issued_at = ?, wht_pdf_url = ?, updated_at = ? WHERE id = ? AND status = 'paid'`)
    .bind(typeof d.cert_no === "string" ? d.cert_no.slice(0, 64) : null, issuedAt,
      typeof d.pdf_url === "string" && /^https:\/\//.test(d.pdf_url) ? d.pdf_url.slice(0, 1000) : null, now, item)
    .run();
  return (res.meta.changes ?? 0) > 0;
}

// ---------------------------------------------------------------------------------------------------------------
// What people see
// ---------------------------------------------------------------------------------------------------------------

export type MyPayout = {
  pay_date: string; gross_satang: number; wht_satang: number | null; net_satang: number | null; status: string;
  paid_at: number | null; wht_cert_no: string | null; wht_pdf_url: string | null;
};

/** FR-R36: the partner's own payout lines and yearly totals (for their own tax return). */
export async function myPayouts(db: D1Database, actor: Actor, now: number = Date.now()): Promise<{ items: MyPayout[]; years: { year: string; gross: number; wht: number; net: number }[] }> {
  const partnerId = requirePartner(actor);
  const { results } = await db
    .prepare(
      `SELECT b.pay_date, i.gross_satang, i.wht_satang, i.net_satang, i.status, i.paid_at, i.wht_cert_no, i.wht_pdf_url, i.wht_issued_at
       FROM payout_items i JOIN payout_batches b ON b.id = i.batch_id WHERE i.partner_id = ? ORDER BY b.pay_date DESC LIMIT 400`,
    )
    .bind(partnerId)
    .all<MyPayout & { wht_issued_at: number | null }>();
  const years = new Map<string, { year: string; gross: number; wht: number; net: number }>();
  for (const r of results) {
    if (r.status !== "paid" || !r.paid_at) continue;
    const y = bkkDate(r.paid_at).slice(0, 4);
    const t = years.get(y) ?? { year: y, gross: 0, wht: 0, net: 0 };
    t.gross += r.gross_satang;
    t.wht += r.wht_satang ?? 0;
    t.net += r.net_satang ?? 0;
    years.set(y, t);
  }
  return {
    // the 50 ทวิ link from Bisedd lives 7 days
    items: results.map(({ wht_issued_at, ...r }) => ({ ...r, wht_pdf_url: wht_issued_at && now - wht_issued_at < 7 * 86_400_000 ? r.wht_pdf_url : null })),
    years: [...years.values()].sort((a, b) => b.year.localeCompare(a.year)),
  };
}

export type PayoutRun = {
  id: string; pay_date: string; status: string; gross_satang: number; wht_satang: number; vat_satang: number; net_satang: number;
  price_error: string | null; approved_by: string | null;
  items: { id: string; display_name: string; payee_name: string; gross_satang: number; wht_satang: number | null; net_satang: number | null; status: string; bank: string; sync_error: string | null; wht_cert_no: string | null }[];
};

export async function payoutRuns(db: D1Database, actor: Actor, limit = 10): Promise<PayoutRun[]> {
  if (!hasRole(actor, "payout_approver") && !hasRole(actor, "reviewer")) throw new DbAuthError("requires a staff role");
  const { results: batches } = await db
    .prepare(`SELECT id, pay_date, status, gross_satang, wht_satang, vat_satang, net_satang, price_error, approved_by FROM payout_batches ORDER BY pay_date DESC LIMIT ?`)
    .bind(Math.min(Math.max(limit, 1), 60))
    .all<Omit<PayoutRun, "items">>();
  const out: PayoutRun[] = [];
  for (const b of batches) {
    const { results: items } = await db
      .prepare(
        `SELECT i.id, p.display_name, i.payee_name, i.gross_satang, i.wht_satang, i.net_satang, i.status, i.sync_error, i.wht_cert_no, a.bank_code, a.account_last4
         FROM payout_items i JOIN partners p ON p.id = i.partner_id JOIN partner_bank_accounts a ON a.id = i.bank_account_id
         WHERE i.batch_id = ? ORDER BY i.payee_name`,
      )
      .bind(b.id)
      .all<PayoutRun["items"][number] & { bank_code: string; account_last4: string }>();
    out.push({ ...b, items: items.map(({ bank_code, account_last4, ...i }) => ({ ...i, bank: `${BANKS[bank_code] ?? bank_code} …${account_last4}` })) });
  }
  return out;
}
