import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addAdjustment, applyPricing, approveBatch, createPartner, createPayoutBatch, DbAuthError, draftBatchesToPrice, longNegativeBalances, markItemPaid, markSynced,
  myPayouts, newFileKey, openFile, payoutRules, payoutRuns, submitTaxInvoice, pendingBiseddSync, pricingProblems, processInboundEvents, recordFile, recordInboundEvent,
  releaseHeldRun, reviewSubmission, setSetting, submitBankAccount, submitKyc, transferCsv, upsertUser, voidItem,
  type Actor, type DataKeys, type PriceRequest,
} from "../src";
import { freshDb } from "./d1";

const T0 = Date.parse("2026-11-10T03:00:00Z");
const admin: Actor = { kind: "staff", userId: "u-admin", email: "admin@example.test", roles: ["admin"] };
const reviewer: Actor = { kind: "staff", userId: "u-rev", email: "rev@example.test", roles: ["reviewer"] };
const approver: Actor = { kind: "staff", userId: "u-pay", email: "pay@example.test", roles: ["payout_approver"] };
const cron: Actor = { kind: "system", job: "payouts" };
const keys: DataKeys = { current: 1, keys: { 1: btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => 200 - i))) } };
const secrets = { dataKeys: keys, taxIdHmacKey: "hmac-test-key-0123456789abcdef0123456789" };

function thaiId(first12: string): string {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (13 - i);
  return first12 + ((11 - (sum % 11)) % 10);
}

let db: D1Database;
let dispose: () => Promise<void>;
let n = 0;
beforeEach(async () => {
  ({ db, dispose } = await freshDb());
  await setSetting(db, admin, { key: "partner_signup", value: "open" }, T0 - 1000);
});
afterEach(async () => dispose());

type P = { kind: "partner"; userId: string; partnerId: string };
async function partner(opts: { type?: "individual" | "juristic"; vat?: boolean; verify?: boolean; sub?: string } = {}): Promise<P> {
  const sub = opts.sub ?? `p${++n}`;
  const type = opts.type ?? "individual";
  const userId = await upsertUser(db, { provider: "google", sub, email: `${sub}@example.test`, displayName: sub }, T0);
  const { partnerId } = await createPartner(db, { kind: "partner", userId, partnerId: null },
    { type, displayName: `Partner ${sub}`, adultConfirmed: true, agreementAccepted: true, email: `${sub}@example.test` }, T0);
  const p: P = { kind: "partner", userId, partnerId };
  if (opts.verify === false) return p;
  const file = async (purpose: string) => {
    const { id, r2Key } = newFileKey(partnerId);
    await recordFile(db, p, { id, r2Key, purpose, contentType: "image/jpeg", sizeBytes: 10 }, T0);
    return id;
  };
  const docs = type === "juristic" ? [await file("company_cert"), await file("director_id"), ...(opts.vat ? [await file("vat_cert")] : [])] : [await file("id_card"), await file("selfie")];
  const kyc = await submitKyc(db, p, { legalName: `ชื่อ ${sub}`, taxId: thaiId(type === "juristic" ? String(10555612300 + n).padStart(12, "0") : String(110170020700 + n)), address: "99/1 ถนนสุขุมวิท กรุงเทพฯ 10110",
    branchCode: type === "juristic" ? "00000" : null, vatRegistered: opts.vat, fileIds: docs }, secrets, T0);
  const bank = await submitBankAccount(db, p, { bankCode: "004", accountNo: `12345678${String(n).padStart(2, "0")}`, accountName: `ชื่อ ${sub}`, bookFileId: await file("bank_book") }, secrets, T0);
  await reviewSubmission(db, reviewer, { kind: "kyc", id: kyc, approve: true }, T0);
  await reviewSubmission(db, reviewer, { kind: "bank", id: bank, approve: true }, T0);
  return p;
}
/** Commission closed on `day` (default well past the 30-day hold of brand-06 for the November pay days). */
async function earn(p: P, satang: number, held: string | null = null, day = "2026-10-05") {
  const run = `cr_${++n}`;
  await db.prepare(`INSERT INTO commission_runs (id, partner_id, close_date, schedule_id, pool_satang, rate_bp, commission_satang, held_reason, created_at) VALUES (?, ?, ?, 'ts_first', ?, 500, ?, ?, ?)`)
    .bind(run, p.partnerId, `2026-11-${String(n % 28 + 1).padStart(2, "0")}`, satang * 20, satang, held, T0).run();
  await db.prepare(`INSERT INTO ledger_entries (id, partner_id, kind, amount_satang, entry_date, ref_table, ref_id, created_at) VALUES (?, ?, 'commission', ?, ?, 'commission_runs', ?, ?)`)
    .bind(`le_${run}`, p.partnerId, satang, day, run, T0).run();
  return run;
}
/** What Bisedd would answer to IC-05: 3 % withheld, no VAT. */
const price = (req: PriceRequest) => ({
  items: req.items.map((i, k) => {
    const wht = Math.floor(i.gross_satang * 0.03);
    return { item_id: i.item_id, expense_ref: `EX-${k + 1}`, wht_rate_bp: 300, wht_satang: wht, vat_satang: 0, net_satang: i.gross_satang - wht };
  }),
});
const balance = (p: P) => db.prepare(`SELECT coalesce(sum(amount_satang), 0) AS n FROM ledger_entries WHERE partner_id = ?`).bind(p.partnerId).first<{ n: number }>().then((r) => r!.n);

describe("FR-R31 who is in a pay run", () => {
  it("verified partners with a positive balance only; VAT-registered are in (brand-14); held closes wait for release", async () => {
    const ok = await partner();
    const unverified = await partner({ verify: false });
    const vat = await partner({ type: "juristic", vat: true });
    const heldP = await partner();
    const negative = await partner();
    await earn(ok, 189_600);
    await earn(unverified, 50_000);
    await earn(vat, 70_000);
    const heldRun = await earn(heldP, 90_000, "first");
    await db.prepare(`INSERT INTO ledger_entries (id, partner_id, kind, amount_satang, entry_date, ref_table, ref_id, created_at) VALUES ('le_neg', ?, 'clawback', -5000, '2026-11-09', 'refunds', 'r1', ?)`).bind(negative.partnerId, T0).run();

    const made = await createPayoutBatch(db, cron, "2026-11-11", T0);
    expect(made).toMatchObject({ items: 2, gross_satang: 259_600, waiting: 0 });
    expect(await createPayoutBatch(db, cron, "2026-11-11", T0)).toBeNull();
    await expect(releaseHeldRun(db, approver, heldRun, "ok")).rejects.toBeInstanceOf(DbAuthError);
    await releaseHeldRun(db, reviewer, heldRun, "ตรวจแล้ว ยอดจริง", T0);
    // the next day: the released partner joins; the first one still has an open line, so is not paid twice
    expect(await createPayoutBatch(db, cron, "2026-11-12", T0)).toMatchObject({ items: 1, gross_satang: 90_000 });
    await expect(createPayoutBatch(db, admin, "2026-11-13")).rejects.toBeInstanceOf(DbAuthError);
  });
});

describe("IC-05 pricing → FR-R33 approval → FR-R34 transfer → IC-06", () => {
  it("runs a whole pay day and books the payout", async () => {
    const p = await partner({ sub: "kelvin" });
    await earn(p, 189_600);
    await createPayoutBatch(db, cron, "2026-11-11", T0);
    const [req] = await draftBatchesToPrice(db, cron, keys);
    expect(req.items[0].payee).toMatchObject({ type: "individual", legal_name: "ชื่อ kelvin", vat_registered: false });
    expect(req.items[0].payee.tax_id).toMatch(/^\d{13}$/);

    const answer = price(req);
    expect(pricingProblems(req, { items: [{ ...answer.items[0], net_satang: 1 }] })).toMatch(/net/);
    expect(pricingProblems(req, { items: [] })).toMatch(/expected 1/);
    // B2 answers a year-to-date rate for individuals that need not be whole basis points
    expect(pricingProblems(req, { items: [{ ...answer.items[0], wht_rate_bp: 299.99 }] })).toBeNull();
    expect(await applyPricing(db, cron, req, { items: [] }, T0)).toMatch(/expected/);
    expect(await applyPricing(db, cron, req, answer, T0)).toBeNull();
    const [run] = await payoutRuns(db, approver);
    expect(run).toMatchObject({ status: "priced", gross_satang: 189_600, wht_satang: 5_688, net_satang: 183_912, price_error: null });

    await expect(approveBatch(db, reviewer, run.id, 183_912)).rejects.toBeInstanceOf(DbAuthError);
    await expect(approveBatch(db, approver, run.id, 183_900, T0)).rejects.toThrow(/ยอดรวมเปลี่ยน/);
    // FR-R33: the partner being paid cannot approve, even holding the role
    const self: Actor = { kind: "staff", userId: p.userId, email: "kelvin@example.test", roles: ["admin"] };
    await expect(approveBatch(db, self, run.id, 183_912, T0)).rejects.toThrow(/ให้คุณเอง/);
    await approveBatch(db, approver, run.id, 183_912, T0);

    const csv = await transferCsv(db, approver, run.id, keys, T0);
    expect(csv).toContain(`,ชื่อ kelvin,004,ธนาคารกสิกรไทย,12345678`);
    expect(csv.trim().endsWith(",1839.12")).toBe(true);
    await expect(transferCsv(db, reviewer, run.id, keys)).rejects.toBeInstanceOf(DbAuthError);

    const item = run.items[0].id;
    await expect(markItemPaid(db, approver, item, { bankRef: "" }, T0)).rejects.toThrow(/อ้างอิง/);
    await markItemPaid(db, approver, item, { bankRef: "KB20261111-001" }, T0 + 1000);
    await markItemPaid(db, approver, item, { bankRef: "again" }, T0 + 2000).catch(() => undefined);
    expect(await balance(p)).toBe(0);
    expect((await payoutRuns(db, approver))[0].status).toBe("done");
    const sync = await pendingBiseddSync(db, cron);
    expect(sync).toEqual([{ item_id: item, action: "paid", paid_at: "2026-11-10T10:00:01+07:00", bank_ref: "KB20261111-001", amount_satang: 183_912 }]);
    await markSynced(db, cron, item, "Bisedd 502");
    expect((await payoutRuns(db, approver))[0].items[0].sync_error).toBe("Bisedd 502");
    await markSynced(db, cron, item, null);
    expect(await pendingBiseddSync(db, cron)).toEqual([]);

    // payout.wht_issued (IC-03) → the partner sees the 50 ทวิ
    await recordInboundEvent(db, { kind: "bisedd" }, { id: "evt_wht1", type: "payout.wht_issued", created_at: "2026-11-11T05:00:00Z", api_version: "2026-11-03",
      data: { item_id: item, expense_ref: "EX-1", cert_no: "WT2026110001", issued_at: "2026-11-11T12:00:00+07:00", pdf_url: "https://app.bisedd.com/x.pdf" } }, T0 + 3000);
    await processInboundEvents(db, cron, { now: T0 + 4000 });
    const mine = await myPayouts(db, p, T0 + 5000);
    expect(mine.items[0]).toMatchObject({ pay_date: "2026-11-11", gross_satang: 189_600, wht_satang: 5_688, net_satang: 183_912, status: "paid", wht_cert_no: "WT2026110001", wht_pdf_url: "https://app.bisedd.com/x.pdf" });
    expect(mine.years).toEqual([{ year: "2026", gross: 189_600, wht: 5_688, net: 183_912 }]);
    expect((await myPayouts(db, p, T0 + 9 * 86_400_000)).items[0].wht_pdf_url).toBeNull();
    const other = await partner();
    expect((await myPayouts(db, other)).items).toEqual([]);
  });

  it("a bounced transfer books nothing, tells Bisedd to void, and the balance is paid in a later run", async () => {
    const p = await partner();
    await earn(p, 100_000);
    await createPayoutBatch(db, cron, "2026-11-11", T0);
    const [req] = await draftBatchesToPrice(db, cron, keys);
    await applyPricing(db, cron, req, price(req), T0);
    const [run] = await payoutRuns(db, approver);
    await approveBatch(db, approver, run.id, run.net_satang, T0);
    await voidItem(db, approver, run.items[0].id, "บัญชีปลายทางปิดแล้ว", T0);
    expect(await balance(p)).toBe(100_000);
    expect((await payoutRuns(db, approver))[0]).toMatchObject({ status: "done", items: [{ status: "failed" }] });
    expect((await pendingBiseddSync(db, cron))[0]).toMatchObject({ action: "void" });
    expect(await createPayoutBatch(db, cron, "2026-11-12", T0)).toMatchObject({ items: 1, gross_satang: 100_000 });
  });
});

describe("brand-06 / brand-15 (0009): 30-day hold, 500 baht minimum, long negative balances", () => {
  it("pays commission only 30 days after its close day, adjustments at once, and only from 500 baht", async () => {
    expect(await payoutRules(db, cron, T0)).toEqual({ hold_days: 30, min_satang: 50_000, negative_alert_days: 90 });
    const p = await partner();
    await earn(p, 40_000, null, "2026-10-11"); // payable on 2026-11-10 and after
    await earn(p, 90_000, null, "2026-11-01"); // still young on 2026-11-11
    // 400 baht payable < 500 baht minimum: nobody is paid, the partner is counted as waiting
    expect(await createPayoutBatch(db, cron, "2026-11-11", T0)).toMatchObject({ items: 0, waiting: 1 });
    // a staff adjustment is payable at once (Kelvin's R4 test) and a refund clawback comes off at once
    await addAdjustment(db, admin, p.partnerId, 15_000, "ทดสอบรอบจ่าย R4", T0);
    await db.prepare(`INSERT INTO ledger_entries (id, partner_id, kind, amount_satang, entry_date, ref_table, ref_id, created_at) VALUES ('le_cb', ?, 'clawback', -2000, '2026-11-10', 'refunds', 'r9', ?)`).bind(p.partnerId, T0).run();
    const made = await createPayoutBatch(db, cron, "2026-11-12", T0);
    expect(made).toMatchObject({ items: 1, gross_satang: 53_000 });
    // the young 900 baht stays in the balance for a later run
    expect(await balance(p)).toBe(143_000);
  });

  it("flags a balance below zero for more than 90 days to the admin only (nothing is collected)", async () => {
    const p = await partner();
    await db.prepare(`INSERT INTO ledger_entries (id, partner_id, kind, amount_satang, entry_date, ref_table, ref_id, created_at) VALUES ('le_a', ?, 'clawback', -3000, '2026-07-01', 'refunds', 'ra', ?)`).bind(p.partnerId, T0).run();
    const q = await partner();
    await db.prepare(`INSERT INTO ledger_entries (id, partner_id, kind, amount_satang, entry_date, ref_table, ref_id, created_at) VALUES ('le_b', ?, 'clawback', -3000, '2026-10-01', 'refunds', 'rb', ?)`).bind(q.partnerId, T0).run();
    await expect(longNegativeBalances(db, reviewer, 90, T0)).rejects.toBeInstanceOf(DbAuthError);
    expect(await longNegativeBalances(db, admin, 90, T0)).toEqual([{ partner_id: p.partnerId, display_name: expect.any(String), balance_satang: -3000, negative_since: "2026-07-01" }]);
  });
});

describe("brand-14 (0009): VAT-registered partners are paid + VAT against their tax invoice", () => {
  it("needs ภ.พ.20 to say VAT-registered", async () => {
    const p = await partner({ type: "juristic", verify: false });
    const f = async (purpose: string) => { const { id, r2Key } = newFileKey(p.partnerId); await recordFile(db, p, { id, r2Key, purpose, contentType: "image/jpeg", sizeBytes: 10 }, T0); return id; };
    const input = { legalName: "บริษัท ทดสอบ จำกัด", taxId: thaiId("010555612399"), address: "99/1 ถนนสุขุมวิท กรุงเทพฯ 10110", branchCode: "00000", vatRegistered: true };
    await expect(submitKyc(db, p, { ...input, fileIds: [await f("company_cert"), await f("director_id")] }, secrets, T0)).rejects.toThrow(/ภ.พ.20/);
    await expect(submitKyc(db, p, { ...input, fileIds: [await f("company_cert"), await f("director_id"), await f("selfie")] }, secrets, T0)).rejects.toThrow(/ไม่ถูกต้อง/);
    await submitKyc(db, p, { ...input, fileIds: [await f("company_cert"), await f("director_id"), await f("vat_cert")] }, secrets, T0);
    expect((await db.prepare(`SELECT vat_registered AS v FROM partner_kyc WHERE partner_id = ? AND status = 'pending'`).bind(p.partnerId).first<{ v: number }>())!.v).toBe(1);
  });

  it("records the transfer only after the partner sends a tax invoice; the approver may open it", async () => {
    const p = await partner({ type: "juristic", vat: true });
    const other = await partner();
    await earn(p, 100_000);
    await createPayoutBatch(db, cron, "2026-11-11", T0);
    const [req] = await draftBatchesToPrice(db, cron, keys);
    expect(req.items[0].payee.vat_registered).toBe(true);
    // Bisedd (B2): 3 % withheld from gross, VAT 7 % added
    await applyPricing(db, cron, req, { items: [{ item_id: req.items[0].item_id, expense_ref: "EX-1", wht_rate_bp: 300, wht_satang: 3_000, vat_satang: 7_000, net_satang: 104_000 }] }, T0);
    const [run] = await payoutRuns(db, approver);
    await approveBatch(db, approver, run.id, 104_000, T0);
    const item = run.items[0].id;
    await expect(markItemPaid(db, approver, item, { bankRef: "KB-1" }, T0)).rejects.toThrow(/ใบกำกับภาษี/);
    expect((await myPayouts(db, p, T0)).items[0]).toMatchObject({ needs_tax_invoice: true, vat_satang: 7_000, tax_invoice_no: null });

    const upload = async (who: P, purpose: string) => { const { id, r2Key } = newFileKey(who.partnerId); await recordFile(db, who, { id, r2Key, purpose, contentType: "application/pdf", sizeBytes: 10 }, T0); return id; };
    const inv = await upload(p, "tax_invoice");
    await expect(submitTaxInvoice(db, other, item, { number: "INV-1", date: "2026-11-10", fileId: await upload(other, "tax_invoice") }, T0)).rejects.toThrow(/ไม่ต้องส่ง/);
    await expect(submitTaxInvoice(db, p, item, { number: "INV-1", date: "2026-11-10", fileId: await upload(p, "selfie") }, T0)).rejects.toThrow(/แนบไฟล์/);
    await expect(submitTaxInvoice(db, p, item, { number: "INV-1", date: "2026-12-01", fileId: inv }, T0)).rejects.toThrow(/วันที่/);
    await expect(submitTaxInvoice(db, p, item, { number: "", date: "2026-11-10", fileId: inv }, T0)).rejects.toThrow(/เลขที่/);
    await submitTaxInvoice(db, p, item, { number: "INV-1", date: "2026-11-10", fileId: inv }, T0);
    expect((await payoutRuns(db, approver))[0].items[0]).toMatchObject({ tax_invoice_no: "INV-1", tax_invoice_date: "2026-11-10", tax_invoice_file_id: inv });
    expect(await openFile(db, approver, inv, T0)).not.toBeNull();
    expect(await openFile(db, other, inv, T0)).toBeNull();
    await markItemPaid(db, approver, item, { bankRef: "KB-1" }, T0);
    // the partner earned gross; VAT is RREVX's input tax, not commission
    expect(await balance(p)).toBe(0);
    await expect(submitTaxInvoice(db, p, item, { number: "INV-2", date: "2026-11-10", fileId: inv }, T0)).rejects.toThrow(/โอนไปแล้ว/);
  });
});
