import type { D1Database, D1PreparedStatement } from "./d1-types";
import { DbAuthError, DbInputError, hasRole, requirePartner, requireRole, type Actor } from "./actor";
import { auditStatement } from "./audit";
import { dataKeyBytes, decryptField, encryptField, taxIdHmac, validThaiId, type DataKeys } from "./crypto";
import { newId } from "./ids";

// R4 part 1 (docs/SPEC.md FR-R05–R09, docs/SPEC-D1.md FR-R63–R64): who the partner is and where the money goes.
// A partner becomes `verified` (payable) when the latest identity check AND the latest bank account are approved.

// 0009 (brand-14): vat_cert = ภ.พ.20 of a VAT-registered partner · tax_invoice = their tax invoice for a payout line
export const FILE_PURPOSES = ["id_card", "selfie", "company_cert", "director_id", "bank_book", "vat_cert", "tax_invoice"] as const;
export type FilePurpose = (typeof FILE_PURPOSES)[number];
export const FILE_TYPES = ["image/jpeg", "image/png", "application/pdf"] as const;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

/** FR-R07: the fixed list of banks (code = Bank of Thailand 3-digit code). */
export const BANKS: Record<string, string> = {
  "002": "ธนาคารกรุงเทพ", "004": "ธนาคารกสิกรไทย", "006": "ธนาคารกรุงไทย", "011": "ธนาคารทหารไทยธนชาต",
  "014": "ธนาคารไทยพาณิชย์", "025": "ธนาคารกรุงศรีอยุธยา", "069": "ธนาคารเกียรตินาคินภัทร", "022": "ธนาคารซีไอเอ็มบี ไทย",
  "067": "ธนาคารทิสโก้", "024": "ธนาคารยูโอบี", "073": "ธนาคารแลนด์ แอนด์ เฮ้าส์", "030": "ธนาคารออมสิน",
  "034": "ธนาคารเพื่อการเกษตรและสหกรณ์การเกษตร", "033": "ธนาคารอาคารสงเคราะห์", "066": "ธนาคารอิสลามแห่งประเทศไทย",
};

export type VerificationSecrets = { dataKeys: DataKeys | null; taxIdHmacKey: string | null };

function requireSecrets(s: VerificationSecrets): { dataKeys: DataKeys; taxIdHmacKey: string } {
  if (!s.dataKeys || !s.taxIdHmacKey || s.taxIdHmacKey.length < 32) {
    throw new DbInputError("ระบบยืนยันตัวตนยังไม่พร้อม (ยังไม่ได้ตั้งค่าคีย์เข้ารหัส) ติดต่อทีมงาน");
  }
  // a key that is set but not 32 bytes would otherwise fail deep inside encryption with no clue
  if (!dataKeyBytes(s.dataKeys.keys[s.dataKeys.current] ?? "")) {
    throw new DbInputError("ระบบยืนยันตัวตนยังไม่พร้อม: RAANNY_DATA_KEY ต้องเป็น 32 ไบต์ (openssl rand -base64 32) ติดต่อทีมงาน");
  }
  return { dataKeys: s.dataKeys, taxIdHmacKey: s.taxIdHmacKey };
}

const clean = (v: string, max: number) => v.normalize("NFC").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

// ---------------------------------------------------------------------------------------------------------------
// Files (FR-R63)
// ---------------------------------------------------------------------------------------------------------------

/** The R2 key for a new file of this partner (raanny-api stores the bytes there, then calls recordFile). */
export function newFileKey(partnerId: string): { id: string; r2Key: string } {
  const id = newId("f");
  return { id, r2Key: `verify/${partnerId}/${id}` };
}

export async function recordFile(
  db: D1Database,
  actor: Actor,
  input: { id: string; r2Key: string; purpose: string; contentType: string; sizeBytes: number },
  now: number = Date.now(),
): Promise<void> {
  const partnerId = requirePartner(actor);
  if (!(FILE_PURPOSES as readonly string[]).includes(input.purpose)) throw new DbInputError("ชนิดเอกสารไม่ถูกต้อง");
  if (!(FILE_TYPES as readonly string[]).includes(input.contentType)) throw new DbInputError("รับเฉพาะ JPG, PNG หรือ PDF");
  if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 1 || input.sizeBytes > MAX_FILE_BYTES) throw new DbInputError("ไฟล์ต้องไม่เกิน 5 MB");
  if (!input.r2Key.startsWith(`verify/${partnerId}/`)) throw new DbAuthError("not this partner's file key");
  await db.batch([
    db
      .prepare(`INSERT INTO files (id, partner_id, purpose, r2_key, content_type, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(input.id, partnerId, input.purpose, input.r2Key, input.contentType, input.sizeBytes, now),
    auditStatement(db, actor, "file.upload", { table: "files", id: input.id }, { purpose: input.purpose, size: input.sizeBytes }, now),
  ]);
}

/** FR-R09: the owner or a reviewer may open a file; every opening is audited. */
export async function openFile(
  db: D1Database,
  actor: Actor,
  fileId: string,
  now: number = Date.now(),
): Promise<{ r2Key: string; contentType: string; purpose: string } | null> {
  const row = await db
    .prepare(`SELECT partner_id, r2_key, content_type, purpose FROM files WHERE id = ?`)
    .bind(fileId)
    .first<{ partner_id: string; r2_key: string; content_type: string; purpose: string }>();
  if (!row) return null;
  const owner = actor.kind === "partner" && actor.partnerId === row.partner_id;
  // brand-14: a payout approver checks the partner's tax invoice before recording the transfer
  if (!owner && !hasRole(actor, "reviewer") && !(row.purpose === "tax_invoice" && hasRole(actor, "payout_approver"))) return null;
  await auditStatement(db, actor, "file.view", { table: "files", id: fileId }, { purpose: row.purpose }, now).run();
  return { r2Key: row.r2_key, contentType: row.content_type, purpose: row.purpose };
}

async function requireOwnFiles(db: D1Database, partnerId: string, ids: string[], purposes: FilePurpose[]): Promise<void> {
  if (ids.length !== purposes.length || new Set(ids).size !== ids.length) throw new DbInputError("กรุณาแนบเอกสารให้ครบ");
  for (let i = 0; i < ids.length; i++) {
    const f = await db.prepare(`SELECT purpose FROM files WHERE id = ? AND partner_id = ?`).bind(ids[i], partnerId).first<{ purpose: string }>();
    if (!f || f.purpose !== purposes[i]) throw new DbInputError("เอกสารที่แนบไม่ถูกต้อง อัปโหลดใหม่อีกครั้ง");
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Submissions (partner)
// ---------------------------------------------------------------------------------------------------------------

export type KycInput = {
  legalName: string;
  taxId: string;
  address: string;
  /** juristic only, "00000" = head office */
  branchCode?: string | null;
  vatRegistered?: boolean;
  /** individual: [id_card, selfie] · juristic: [company_cert, director_id] (+ vat_cert when VAT-registered, brand-14) */
  fileIds: string[];
};

/** FR-R05/R06: a new submission replaces any earlier one and pauses payouts until reviewed. */
export async function submitKyc(
  db: D1Database,
  actor: Actor,
  input: KycInput,
  secrets: VerificationSecrets,
  now: number = Date.now(),
): Promise<string> {
  const partnerId = requirePartner(actor);
  const { dataKeys, taxIdHmacKey } = requireSecrets(secrets);
  const p = await db.prepare(`SELECT type, status FROM partners WHERE id = ?`).bind(partnerId).first<{ type: string; status: string }>();
  if (!p || p.status === "suspended" || p.status === "closed") throw new DbInputError("บัญชีนี้ส่งเอกสารไม่ได้");
  const juristic = p.type === "juristic";
  const legalName = clean(input.legalName, 200);
  const taxId = input.taxId.replace(/\D/g, "");
  const address = clean(input.address, 500);
  if (legalName.length < 2) throw new DbInputError(juristic ? "กรอกชื่อนิติบุคคลตามหนังสือรับรอง" : "กรอกชื่อ-นามสกุลตามบัตรประชาชน");
  if (!validThaiId(taxId)) throw new DbInputError(juristic ? "เลขทะเบียนนิติบุคคลไม่ถูกต้อง" : "เลขประจำตัวประชาชนไม่ถูกต้อง");
  // juristic registration numbers start with 0, personal IDs never do (Bisedd checks the same for 50 ทวิ, B2)
  if (juristic !== taxId.startsWith("0")) {
    throw new DbInputError(juristic ? "เลขทะเบียนนิติบุคคลต้องขึ้นต้นด้วย 0" : "เลขนี้เป็นเลขนิติบุคคล — บัญชีนี้เป็นบุคคลธรรมดา ใช้เลขประจำตัวประชาชน");
  }
  if (address.length < 10) throw new DbInputError("กรอกที่อยู่ให้ครบ (ใช้ในหนังสือรับรองการหักภาษี ณ ที่จ่าย)");
  let branch: string | null = null;
  if (juristic) {
    branch = (input.branchCode ?? "").replace(/\D/g, "").padStart(5, "0");
    if (!/^\d{5}$/.test(branch)) throw new DbInputError("รหัสสาขาต้องเป็นตัวเลข 5 หลัก (00000 = สำนักงานใหญ่)");
  }
  const vat = juristic && input.vatRegistered === true;
  if (vat && input.fileIds.length < 3) throw new DbInputError("จดทะเบียนภาษีมูลค่าเพิ่ม: แนบ ภ.พ.20 ด้วย");
  await requireOwnFiles(db, partnerId, input.fileIds, juristic ? (vat ? ["company_cert", "director_id", "vat_cert"] : ["company_cert", "director_id"]) : ["id_card", "selfie"]);
  const hash = await taxIdHmac(taxIdHmacKey, taxId);
  const taken = await db
    .prepare(`SELECT 1 AS x FROM partner_kyc WHERE tax_id_hash = ? AND partner_id <> ? AND status IN ('pending', 'approved')`)
    .bind(hash, partnerId)
    .first();
  if (taken) throw new DbInputError("เลขนี้ใช้กับบัญชีพาร์ทเนอร์อื่นแล้ว หนึ่งคน/นิติบุคคลมีได้บัญชีเดียว ติดต่อทีมงาน");
  const id = newId("k");
  await db.batch([
    db.prepare(`UPDATE partner_kyc SET status = 'replaced' WHERE partner_id = ? AND status IN ('pending', 'approved', 'rejected')`).bind(partnerId),
    db
      .prepare(
        `INSERT INTO partner_kyc (id, partner_id, type, legal_name, tax_id_enc, tax_id_hash, tax_id_last4, branch_code, address, vat_registered, file_ids, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, partnerId, p.type, legalName, await encryptField(dataKeys, taxId), hash, taxId.slice(-4), branch, address,
        vat ? 1 : 0, JSON.stringify(input.fileIds), now),
    ...recomputeVerified(db, partnerId, now),
    auditStatement(db, actor, "kyc.submit", { table: "partner_kyc", id }, { type: p.type, tax_id_last4: taxId.slice(-4), juristic }, now),
  ]);
  return id;
}

/** FR-R07/R08: a new bank account waits for review; payouts pause meanwhile. */
export async function submitBankAccount(
  db: D1Database,
  actor: Actor,
  /** bookFileId: optional since Kelvin 5 Nov 2569 ("รูปหน้าสมุดไม่ต้องใช้") — checked only when given */
  input: { bankCode: string; accountNo: string; accountName: string; bookFileId?: string | null },
  secrets: VerificationSecrets,
  now: number = Date.now(),
): Promise<string> {
  const partnerId = requirePartner(actor);
  const { dataKeys } = requireSecrets(secrets);
  if (!BANKS[input.bankCode]) throw new DbInputError("เลือกธนาคารจากรายการ");
  const accountNo = input.accountNo.replace(/\D/g, "");
  if (!/^\d{10,15}$/.test(accountNo)) throw new DbInputError("เลขบัญชีต้องเป็นตัวเลข 10–15 หลัก");
  const accountName = clean(input.accountName, 200);
  if (accountName.length < 2) throw new DbInputError("กรอกชื่อบัญชีตามหน้าสมุด");
  const bookFileId = input.bookFileId || null;
  if (bookFileId) await requireOwnFiles(db, partnerId, [bookFileId], ["bank_book"]);
  const id = newId("b");
  await db.batch([
    db.prepare(`UPDATE partner_bank_accounts SET status = 'replaced' WHERE partner_id = ? AND status IN ('pending', 'rejected')`).bind(partnerId),
    db
      .prepare(
        `INSERT INTO partner_bank_accounts (id, partner_id, bank_code, account_no_enc, account_last4, account_name, book_file_id, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, partnerId, input.bankCode, await encryptField(dataKeys, accountNo), accountNo.slice(-4), accountName, bookFileId, now),
    ...recomputeVerified(db, partnerId, now),
    auditStatement(db, actor, "bank.submit", { table: "partner_bank_accounts", id }, { bank_code: input.bankCode, last4: accountNo.slice(-4) }, now),
  ]);
  return id;
}

/**
 * `verified` ⇔ the latest identity check is approved AND the latest bank account is approved (FR-R07, R08).
 * Statements run after the change in the same batch, so they see it. Suspended/closed partners are left alone.
 */
export function recomputeVerified(db: D1Database, partnerId: string, now: number): D1PreparedStatement[] {
  const latestKyc = `(SELECT status FROM partner_kyc WHERE partner_id = ?1 AND status <> 'replaced' ORDER BY submitted_at DESC LIMIT 1)`;
  const latestBank = `(SELECT status FROM partner_bank_accounts WHERE partner_id = ?1 AND status <> 'replaced' ORDER BY submitted_at DESC LIMIT 1)`;
  return [
    db
      .prepare(
        `UPDATE partners SET
           status = CASE WHEN ${latestKyc} = 'approved' AND ${latestBank} = 'approved' THEN 'verified' ELSE 'active' END,
           verified_at = CASE WHEN ${latestKyc} = 'approved' AND ${latestBank} = 'approved' THEN coalesce(verified_at, ?2) ELSE NULL END,
           updated_at = ?2
         WHERE id = ?1 AND status IN ('active', 'verified')`,
      )
      .bind(partnerId, now),
  ];
}

// ---------------------------------------------------------------------------------------------------------------
// What the partner sees (masked)
// ---------------------------------------------------------------------------------------------------------------

export type MyVerification = {
  partner_type: "individual" | "juristic";
  partner_status: string;
  kyc: { legal_name: string; tax_id_last4: string; branch_code: string | null; status: string; reject_reason: string | null; submitted_at: number } | null;
  bank: { bank_code: string; bank_name: string; account_last4: string; account_name: string; status: string; reject_reason: string | null; submitted_at: number } | null;
  /** an approved account still used for payouts while a new one waits (FR-R08) */
  approved_bank: { bank_name: string; account_last4: string } | null;
};

export async function myVerification(db: D1Database, actor: Actor): Promise<MyVerification> {
  const partnerId = requirePartner(actor);
  const [p, kyc, bank, approved] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT type, status FROM partners WHERE id = ?`).bind(partnerId),
    db.prepare(`SELECT legal_name, tax_id_last4, branch_code, status, reject_reason, submitted_at FROM partner_kyc WHERE partner_id = ? AND status <> 'replaced' ORDER BY submitted_at DESC LIMIT 1`).bind(partnerId),
    db.prepare(`SELECT bank_code, account_last4, account_name, status, reject_reason, submitted_at FROM partner_bank_accounts WHERE partner_id = ? AND status <> 'replaced' ORDER BY submitted_at DESC LIMIT 1`).bind(partnerId),
    db.prepare(`SELECT bank_code, account_last4 FROM partner_bank_accounts WHERE partner_id = ? AND status = 'approved' ORDER BY submitted_at DESC LIMIT 1`).bind(partnerId),
  ]);
  const b = bank.results[0];
  const a = approved.results[0];
  return {
    partner_type: p.results[0]?.type as "individual" | "juristic",
    partner_status: String(p.results[0]?.status ?? ""),
    kyc: (kyc.results[0] as MyVerification["kyc"]) ?? null,
    bank: b ? { ...(b as Omit<NonNullable<MyVerification["bank"]>, "bank_name">), bank_name: BANKS[String(b.bank_code)] ?? String(b.bank_code) } : null,
    approved_bank: a && b && b.status !== "approved" ? { bank_name: BANKS[String(a.bank_code)] ?? "", account_last4: String(a.account_last4) } : null,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Review (staff: reviewer)
// ---------------------------------------------------------------------------------------------------------------

export type ReviewItem = {
  kind: "kyc" | "bank";
  id: string;
  partner_id: string;
  display_name: string;
  partner_type: string;
  submitted_at: number;
  /** what the reviewer compares with the documents */
  legal_name: string;
  detail: string;
  file_ids: string[];
};

/** Oldest first. Numbers stay masked; the documents show them in full. */
export async function reviewQueue(db: D1Database, actor: Actor): Promise<ReviewItem[]> {
  requireRole(actor, "reviewer");
  const [kyc, bank] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT k.id, k.partner_id, p.display_name, k.type, k.submitted_at, k.legal_name, k.tax_id_last4, k.branch_code, k.address, k.vat_registered, k.file_ids
                FROM partner_kyc k JOIN partners p ON p.id = k.partner_id WHERE k.status = 'pending' ORDER BY k.submitted_at LIMIT 100`),
    db.prepare(`SELECT b.id, b.partner_id, p.display_name, p.type, b.submitted_at, b.bank_code, b.account_last4, b.account_name, b.book_file_id,
                       (SELECT legal_name FROM partner_kyc k WHERE k.partner_id = b.partner_id AND k.status IN ('approved', 'pending') ORDER BY k.submitted_at DESC LIMIT 1) AS legal_name
                FROM partner_bank_accounts b JOIN partners p ON p.id = b.partner_id WHERE b.status = 'pending' ORDER BY b.submitted_at LIMIT 100`),
  ]);
  const items: ReviewItem[] = [
    ...kyc.results.map((r) => ({
      kind: "kyc" as const, id: String(r.id), partner_id: String(r.partner_id), display_name: String(r.display_name), partner_type: String(r.type),
      submitted_at: Number(r.submitted_at), legal_name: String(r.legal_name),
      detail: `เลข …${r.tax_id_last4}${r.branch_code ? ` · สาขา ${r.branch_code}` : ""}${Number(r.vat_registered) ? " · จด VAT" : ""} · ${r.address}`,
      file_ids: JSON.parse(String(r.file_ids)) as string[],
    })),
    ...bank.results.map((r) => ({
      kind: "bank" as const, id: String(r.id), partner_id: String(r.partner_id), display_name: String(r.display_name), partner_type: String(r.type),
      submitted_at: Number(r.submitted_at), legal_name: r.legal_name ? String(r.legal_name) : "(ยังไม่ได้ยืนยันตัวตน)",
      detail: `${BANKS[String(r.bank_code)] ?? r.bank_code} …${r.account_last4} · ชื่อบัญชี ${r.account_name}`,
      file_ids: r.book_file_id ? [String(r.book_file_id)] : [],
    })),
  ];
  return items.sort((a, b) => a.submitted_at - b.submitted_at);
}

/** Approve or reject (with a reason the partner sees). */
export async function reviewSubmission(
  db: D1Database,
  actor: Actor,
  input: { kind: "kyc" | "bank"; id: string; approve: boolean; reason?: string },
  now: number = Date.now(),
): Promise<void> {
  requireRole(actor, "reviewer");
  const table = input.kind === "kyc" ? "partner_kyc" : "partner_bank_accounts";
  const row = await db.prepare(`SELECT partner_id FROM ${table} WHERE id = ? AND status = 'pending'`).bind(input.id).first<{ partner_id: string }>();
  if (!row) throw new DbInputError("รายการนี้ถูกตรวจไปแล้วหรือถูกแทนที่");
  const reason = input.approve ? null : clean(input.reason ?? "", 300);
  if (!input.approve && (!reason || reason.length < 3)) throw new DbInputError("ตีกลับต้องใส่เหตุผลให้พาร์ทเนอร์");
  const by = actor.kind === "staff" ? actor.email : null;
  const statements: D1PreparedStatement[] = [
    db
      .prepare(`UPDATE ${table} SET status = ?, reviewed_by = ?, reviewed_at = ?, reject_reason = ? WHERE id = ? AND status = 'pending'`)
      .bind(input.approve ? "approved" : "rejected", by, now, reason, input.id),
  ];
  // FR-R08: the new account takes over from the old approved one only once it is approved itself.
  if (input.kind === "bank" && input.approve) {
    statements.push(
      db.prepare(`UPDATE partner_bank_accounts SET status = 'replaced' WHERE partner_id = ? AND status = 'approved' AND id <> ?`).bind(row.partner_id, input.id),
    );
  }
  statements.push(
    ...recomputeVerified(db, row.partner_id, now),
    auditStatement(db, actor, `${input.kind}.${input.approve ? "approve" : "reject"}`, { table, id: input.id }, { partner_id: row.partner_id, reason }, now),
  );
  await db.batch(statements);
}

/** FR-R34: the full account number, for the payout approver only (audited). */
export async function revealBankAccount(db: D1Database, actor: Actor, accountId: string, dataKeys: DataKeys | null, now: number = Date.now()): Promise<string> {
  requireRole(actor, "payout_approver");
  if (!dataKeys) throw new DbInputError("ยังไม่ได้ตั้งค่าคีย์เข้ารหัส");
  const row = await db.prepare(`SELECT account_no_enc FROM partner_bank_accounts WHERE id = ?`).bind(accountId).first<{ account_no_enc: string }>();
  if (!row) throw new DbInputError("ไม่พบบัญชี");
  await auditStatement(db, actor, "bank.reveal", { table: "partner_bank_accounts", id: accountId }, {}, now).run();
  return decryptField(dataKeys, row.account_no_enc);
}
