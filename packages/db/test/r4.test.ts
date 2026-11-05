import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createPartner, DbAuthError, decryptField, encryptField, myCustomers, myVerification, newFileKey, openFile,
  processInboundEvents, recordFile, recordInboundEvent, revealBankAccount, reviewQueue, reviewSubmission, setPrimaryCode,
  setSetting, submitBankAccount, submitKyc, taxIdHmac, upsertUser, validThaiId, type Actor, type DataKeys,
  type VerificationSecrets,
} from "../src";
import { freshDb } from "./d1";

const T0 = Date.parse("2026-11-10T03:00:00Z");
const admin: Actor = { kind: "staff", userId: "u-admin", email: "admin@example.test", roles: ["admin"] };
const reviewer: Actor = { kind: "staff", userId: "u-rev", email: "rev@example.test", roles: ["reviewer"] };
const approver: Actor = { kind: "staff", userId: "u-pay", email: "pay@example.test", roles: ["payout_approver"] };
const KEY = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => i + 1)));
const keys: DataKeys = { current: 1, keys: { 1: KEY } };
const secrets: VerificationSecrets = { dataKeys: keys, taxIdHmacKey: "hmac-test-key-0123456789abcdef0123456789" };

/** A valid 13-digit Thai ID from 12 digits (check digit appended). */
function thaiId(first12: string): string {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (13 - i);
  return first12 + ((11 - (sum % 11)) % 10);
}
const ID_A = thaiId("110170020703");
const ID_B = thaiId("310050012345");
const JUR = thaiId("010555612345");

let db: D1Database;
let dispose: () => Promise<void>;
beforeEach(async () => {
  ({ db, dispose } = await freshDb());
  await setSetting(db, admin, { key: "partner_signup", value: "open" }, T0 - 1000);
});
afterEach(async () => dispose());

async function partner(sub: string, type: "individual" | "juristic" = "individual"): Promise<Actor & { partnerId: string }> {
  const userId = await upsertUser(db, { provider: "google", sub, email: `${sub}@example.test`, displayName: sub }, T0);
  const { partnerId } = await createPartner(db, { kind: "partner", userId, partnerId: null },
    { type, displayName: `Partner ${sub}`, adultConfirmed: true, agreementAccepted: true, email: `${sub}@example.test` }, T0);
  return { kind: "partner", userId, partnerId };
}
async function file(p: Actor & { partnerId: string }, purpose: string, contentType = "image/jpeg"): Promise<string> {
  const { id, r2Key } = newFileKey(p.partnerId);
  await recordFile(db, p, { id, r2Key, purpose, contentType, sizeBytes: 123_456 }, T0);
  return id;
}
async function verifyFully(p: Actor & { partnerId: string }, id = ID_A, name = "สมชาย ใจดี") {
  const kyc = await submitKyc(db, p, { legalName: name, taxId: id, address: "99/1 ถนนสุขุมวิท กรุงเทพฯ 10110", fileIds: [await file(p, "id_card"), await file(p, "selfie")] }, secrets, T0);
  const bank = await submitBankAccount(db, p, { bankCode: "004", accountNo: "123-4-56789-0", accountName: name, bookFileId: await file(p, "bank_book") }, secrets, T0);
  await reviewSubmission(db, reviewer, { kind: "kyc", id: kyc, approve: true }, T0 + 1000);
  await reviewSubmission(db, reviewer, { kind: "bank", id: bank, approve: true }, T0 + 2000);
  return { kyc, bank };
}

describe("FR-R64 encryption and the tax-ID HMAC", () => {
  it("encrypts with a fresh IV each time and needs the key to read", async () => {
    const a = await encryptField(keys, "1234567890");
    const b = await encryptField(keys, "1234567890");
    expect(a).toMatch(/^v1\./);
    expect(a).not.toBe(b);
    expect(a).not.toContain("1234567890");
    expect(await decryptField(keys, a)).toBe("1234567890");
    const other: DataKeys = { current: 1, keys: { 1: btoa("x".repeat(32)) } };
    await expect(decryptField(other, a)).rejects.toThrow();
  });

  it("hashes the tax ID exactly like Bisedd's payer_tax_id_hash (brand-17 test vector)", async () => {
    expect(await taxIdHmac("test-key", "0105556123456")).toBe("f6759d9a55f09e99cf47aaacc3c6c337575bb66291c6edfb406b5e710671504f");
    expect(await taxIdHmac("test-key", "0-1055-56123-45-6")).toBe(await taxIdHmac("test-key", "0105556123456"));
  });

  it("checks the Thai ID check digit", () => {
    expect(validThaiId(ID_A)).toBe(true);
    expect(validThaiId(ID_A.slice(0, 12) + ((Number(ID_A[12]) + 1) % 10))).toBe(false);
    expect(validThaiId("123")).toBe(false);
  });
});

describe("FR-R63 files", () => {
  it("records only allowed types/sizes under the partner's own key; owner and reviewers open them, audited", async () => {
    const a = await partner("a");
    const b = await partner("b");
    const { id, r2Key } = newFileKey(a.partnerId);
    await expect(recordFile(db, a, { id, r2Key, purpose: "id_card", contentType: "text/html", sizeBytes: 10 }, T0)).rejects.toThrow(/JPG/);
    await expect(recordFile(db, a, { id, r2Key, purpose: "id_card", contentType: "image/png", sizeBytes: 6_000_000 }, T0)).rejects.toThrow(/5 MB/);
    await expect(recordFile(db, b, { id, r2Key, purpose: "id_card", contentType: "image/png", sizeBytes: 10 }, T0)).rejects.toBeInstanceOf(DbAuthError);
    await recordFile(db, a, { id, r2Key, purpose: "id_card", contentType: "image/png", sizeBytes: 10 }, T0);
    expect(await openFile(db, a, id, T0)).toMatchObject({ r2Key, contentType: "image/png" });
    expect(await openFile(db, b, id, T0)).toBeNull();
    expect(await openFile(db, approver, id, T0)).toBeNull();
    expect(await openFile(db, reviewer, id, T0)).toMatchObject({ r2Key });
    const views = await db.prepare(`SELECT actor_kind FROM audit_log WHERE action = 'file.view' ORDER BY id`).all();
    expect(views.results).toEqual([{ actor_kind: "partner" }, { actor_kind: "staff" }]);
  });
});

describe("FR-R05–R08 identity and bank account", () => {
  it("individual: submit → review → verified; numbers stored encrypted and shown masked", async () => {
    const p = await partner("a");
    await expect(submitKyc(db, p, { legalName: "สมชาย ใจดี", taxId: ID_A, address: "99/1 กรุงเทพฯ 10110", fileIds: [] }, { dataKeys: null, taxIdHmacKey: null }, T0))
      .rejects.toThrow(/ยังไม่พร้อม/);
    await expect(submitKyc(db, p, { legalName: "สมชาย ใจดี", taxId: "1234567890123", address: "99/1 กรุงเทพฯ 10110", fileIds: [] }, secrets, T0))
      .rejects.toThrow(/ไม่ถูกต้อง/);
    await expect(submitKyc(db, p, { legalName: "สมชาย ใจดี", taxId: ID_A, address: "99/1 กรุงเทพฯ 10110", fileIds: [await file(p, "selfie"), await file(p, "id_card")] }, secrets, T0))
      .rejects.toThrow(/เอกสาร/);
    const { kyc, bank } = await verifyFully(p);
    const row = await db.prepare(`SELECT tax_id_enc, tax_id_last4 FROM partner_kyc WHERE id = ?`).bind(kyc).first<{ tax_id_enc: string; tax_id_last4: string }>();
    expect(row!.tax_id_enc).not.toContain(ID_A);
    expect(await decryptField(keys, row!.tax_id_enc)).toBe(ID_A);
    const acct = await db.prepare(`SELECT account_no_enc FROM partner_bank_accounts WHERE id = ?`).bind(bank).first<{ account_no_enc: string }>();
    expect(acct!.account_no_enc).not.toContain("1234567890");
    const v = await myVerification(db, p);
    expect(v).toMatchObject({ partner_status: "verified", kyc: { status: "approved", tax_id_last4: ID_A.slice(-4) }, bank: { status: "approved", account_last4: "7890", bank_name: "ธนาคารกสิกรไทย" } });
    expect(JSON.stringify(v)).not.toContain(ID_A);
    expect((await db.prepare(`SELECT verified_at FROM partners WHERE id = ?`).bind(p.partnerId).first<{ verified_at: number }>())!.verified_at).toBe(T0 + 2000);
  });

  it("a rejection carries a reason; a new bank account pauses payouts until approved (FR-R08)", async () => {
    const p = await partner("a");
    await verifyFully(p);
    const next = await submitBankAccount(db, p, { bankCode: "014", accountNo: "9876543210", accountName: "สมชาย ใจดี", bookFileId: await file(p, "bank_book") }, secrets, T0 + 10_000);
    let v = await myVerification(db, p);
    expect(v).toMatchObject({ partner_status: "active", bank: { status: "pending", bank_name: "ธนาคารไทยพาณิชย์" }, approved_bank: { account_last4: "7890" } });
    await expect(reviewSubmission(db, reviewer, { kind: "bank", id: next, approve: false }, T0)).rejects.toThrow(/เหตุผล/);
    await reviewSubmission(db, reviewer, { kind: "bank", id: next, approve: false, reason: "ชื่อบัญชีไม่ตรงหน้าสมุด" }, T0 + 11_000);
    v = await myVerification(db, p);
    expect(v).toMatchObject({ partner_status: "active", bank: { status: "rejected", reject_reason: "ชื่อบัญชีไม่ตรงหน้าสมุด" } });
    const again = await submitBankAccount(db, p, { bankCode: "014", accountNo: "9876543210", accountName: "สมชาย ใจดี", bookFileId: await file(p, "bank_book") }, secrets, T0 + 12_000);
    await reviewSubmission(db, reviewer, { kind: "bank", id: again, approve: true }, T0 + 13_000);
    v = await myVerification(db, p);
    expect(v).toMatchObject({ partner_status: "verified", bank: { account_last4: "3210" }, approved_bank: null });
    expect(await db.prepare(`SELECT count(*) AS n FROM partner_bank_accounts WHERE partner_id = ? AND status = 'approved'`).bind(p.partnerId).first()).toEqual({ n: 1 });
  });

  it("juristic: registration number, branch, VAT; one tax ID per partner account", async () => {
    const j = await partner("j", "juristic");
    const id = await submitKyc(db, j, { legalName: "บริษัท ตัวอย่าง จำกัด", taxId: JUR, branchCode: "0", vatRegistered: true, address: "1 ถนนพระราม 9 กรุงเทพฯ 10310",
      fileIds: [await file(j, "company_cert", "application/pdf"), await file(j, "director_id"), await file(j, "vat_cert")] }, secrets, T0);
    expect(await db.prepare(`SELECT branch_code, vat_registered FROM partner_kyc WHERE id = ?`).bind(id).first()).toEqual({ branch_code: "00000", vat_registered: 1 });
    const other = await partner("o", "juristic");
    await expect(submitKyc(db, other, { legalName: "บริษัท ตัวอย่าง จำกัด", taxId: JUR, branchCode: "00000", address: "1 ถนนพระราม 9 กรุงเทพฯ 10310",
      fileIds: [await file(other, "company_cert", "application/pdf"), await file(other, "director_id")] }, secrets, T0)).rejects.toThrow(/บัญชีเดียว/);
  });

  it("only reviewers see the queue and decide; only payout approvers see full account numbers (audited)", async () => {
    const p = await partner("a");
    await submitKyc(db, p, { legalName: "สมชาย ใจดี", taxId: ID_B, address: "99/1 ถนนสุขุมวิท กรุงเทพฯ 10110", fileIds: [await file(p, "id_card"), await file(p, "selfie")] }, secrets, T0);
    const bank = await submitBankAccount(db, p, { bankCode: "002", accountNo: "1112223334", accountName: "สมชาย ใจดี", bookFileId: await file(p, "bank_book") }, secrets, T0 + 1);
    const q = await reviewQueue(db, reviewer);
    expect(q.map((i) => [i.kind, i.legal_name])).toEqual([["kyc", "สมชาย ใจดี"], ["bank", "สมชาย ใจดี"]]);
    expect(JSON.stringify(q)).not.toContain(ID_B);
    expect(JSON.stringify(q)).not.toContain("1112223334");
    await expect(reviewQueue(db, p)).rejects.toBeInstanceOf(DbAuthError);
    await expect(reviewQueue(db, approver)).rejects.toBeInstanceOf(DbAuthError);
    await expect(reviewSubmission(db, p, { kind: "bank", id: bank, approve: true })).rejects.toBeInstanceOf(DbAuthError);
    await expect(revealBankAccount(db, reviewer, bank, keys)).rejects.toBeInstanceOf(DbAuthError);
    expect(await revealBankAccount(db, approver, bank, keys, T0)).toBe("1112223334");
    expect(await db.prepare(`SELECT count(*) AS n FROM audit_log WHERE action = 'bank.reveal'`).first()).toEqual({ n: 1 });
  });
});

describe("FR-R20 / Q-R2-3 own purchases by tax ID", () => {
  it("marks the customer as the partner's own when the payer's tax ID hash matches their approved check", async () => {
    const p = await partner("a");
    await setPrimaryCode(db, p, "AAAA", T0);
    await verifyFully(p);
    const bisedd: Actor = { kind: "bisedd" };
    const env = (type: string, data: Record<string, unknown>, n: number) => ({ id: `evt_${n}`, type, created_at: "2026-11-10T03:00:00Z", api_version: "2026-11-03", data });
    const cus = "cus_aaaaaaaaaaaaaaaaaaaaaaaa";
    await recordInboundEvent(db, bisedd, env("referral.attributed", { customer_ref: cus, code: "AAAA", via: "code", click_id: null, signed_up_at: "2026-11-10T10:00:00+07:00" }, 1), T0);
    await recordInboundEvent(db, bisedd, env("payment.succeeded", { payment_ref: "py_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", customer_ref: cus, paid_at: "2026-11-10T11:00:00+07:00",
      amount_ex_vat_satang: 99_000, vat_satang: 6_930, channel: "card", payer_tax_id_hash: await taxIdHmac(secrets.taxIdHmacKey!, ID_A), livemode: true }, 2), T0);
    await processInboundEvents(db, { kind: "system", job: "t" }, { now: T0 + 60_000 });
    expect((await myCustomers(db, p))[0].is_self).toBe(true);
    expect(await db.prepare(`SELECT self_marked_by FROM customers`).first()).toEqual({ self_marked_by: "tax_id" });
  });
});

describe("RAANNY_DATA_KEY formats (fix 5 Nov: a key that is not 32 bytes failed with a generic error)", () => {
  it("accepts base64 and hex 32-byte keys and says clearly when the key is unusable", async () => {
    const { dataKeyBytes } = await import("../src");
    const hex = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
    expect(dataKeyBytes(KEY)?.length).toBe(32);
    expect(dataKeyBytes(` "${KEY}" `)?.length).toBe(32);
    expect(dataKeyBytes(hex)?.[1]).toBe(0x11);
    expect(dataKeyBytes("not a key")).toBeNull();
    expect(dataKeyBytes(btoa("x".repeat(40)))).toBeNull();
    const enc = await encryptField({ current: 1, keys: { 1: hex } }, "1234");
    expect(await decryptField({ current: 1, keys: { 1: hex } }, enc)).toBe("1234");
    const p = await partner("a");
    await expect(submitKyc(db, p, { legalName: "สมชาย ใจดี", taxId: ID_A, address: "99/1 ถนนสุขุมวิท กรุงเทพฯ 10110", fileIds: [] },
      { dataKeys: { current: 1, keys: { 1: "a".repeat(40) } }, taxIdHmacKey: secrets.taxIdHmacKey }, T0)).rejects.toThrow(/32 ไบต์/);
  });
});

describe("FR-R07 without a passbook photo (Kelvin 5 Nov 2569)", () => {
  it("submits and approves a bank account with no file; the old NOT NULL is gone", async () => {
    const p = await partner("a");
    await submitKyc(db, p, { legalName: "สมชาย ใจดี", taxId: ID_A, address: "99/1 ถนนสุขุมวิท กรุงเทพฯ 10110", fileIds: [await file(p, "id_card"), await file(p, "selfie")] }, secrets, T0);
    const bank = await submitBankAccount(db, p, { bankCode: "004", accountNo: "6290000000", accountName: "สมชาย ใจดี" }, secrets, T0);
    const q = await reviewQueue(db, reviewer);
    expect(q.find((i) => i.kind === "bank")?.file_ids).toEqual([]);
    await reviewSubmission(db, reviewer, { kind: "bank", id: bank, approve: true }, T0);
    expect((await myVerification(db, p)).bank).toMatchObject({ status: "approved", account_last4: "0000" });
  });
});

describe("B2: the 13-digit number matches the partner type", () => {
  it("individuals cannot use a juristic number (starts with 0) and juristic partners must", async () => {
    const p = await partner("a");
    await expect(submitKyc(db, p, { legalName: "สมชาย ใจดี", taxId: JUR, address: "99/1 ถนนสุขุมวิท กรุงเทพฯ 10110",
      fileIds: [await file(p, "id_card"), await file(p, "selfie")] }, secrets, T0)).rejects.toThrow(/นิติบุคคล/);
    const j = await partner("j", "juristic");
    await expect(submitKyc(db, j, { legalName: "บริษัท ตัวอย่าง จำกัด", taxId: ID_A, branchCode: "00000", address: "1 ถนนพระราม 9 กรุงเทพฯ 10310",
      fileIds: [await file(j, "company_cert", "application/pdf"), await file(j, "director_id")] }, secrets, T0)).rejects.toThrow(/ขึ้นต้นด้วย 0/);
  });
});
