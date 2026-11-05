import { redirect } from "next/navigation";
import { BANKS, getMyPartner, myVerification } from "@raanny/db";
import { ActionForm } from "@/components/action-form";
import { FileUpload } from "@/components/file-upload";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";
import { submitBankAction, submitKycAction } from "../actions";

const STATUS: Record<string, { text: string; cls: string }> = {
  pending: { text: "รอทีมงานตรวจ", cls: "bg-amber-50 text-amber-800" },
  approved: { text: "ผ่านแล้ว", cls: "bg-green-50 text-green-800" },
  rejected: { text: "ไม่ผ่าน — แก้แล้วส่งใหม่ได้", cls: "bg-red-50 text-red-700" },
};

function Badge({ status }: { status: string }) {
  const s = STATUS[status] ?? { text: status, cls: "bg-slate-100" };
  return <span className={`rounded px-2 py-0.5 text-sm ${s.cls}`}>{s.text}</span>;
}

/** The form stays open until approved; after that it is behind a click so nobody re-submits by accident. */
function Editable({ open, label, children }: { open: boolean; label: string; children: React.ReactNode }) {
  if (open) return <>{children}</>;
  return (
    <details>
      <summary className="cursor-pointer text-sm text-slate-600 underline">{label}</summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

// FR-R05–R09: identity and bank account. Sharing works without this; payouts need both approved.
export default async function VerifyPage() {
  const { actor } = await requireViewer("/app/verify");
  const { DB } = await getEnv();
  if (!(await getMyPartner(DB, actor))) redirect("/app");
  const v = await myVerification(DB, actor);
  const juristic = v.partner_type === "juristic";
  const input = "rounded-md border border-slate-300 px-3 py-2";
  return (
    <section className="flex flex-col gap-10">
      <div>
        <h1 className="text-2xl font-bold">ยืนยันตัวตนและบัญชีรับเงิน</h1>
        <p className="mt-2 text-slate-700">
          แชร์ลิงก์และสะสมค่าคอมได้ตั้งแต่วันแรก แต่จะโอนเงินได้เมื่อยืนยันตัวตนและบัญชีธนาคารผ่านทั้งคู่
          · สถานะตอนนี้: <span className="font-semibold">{v.partner_status === "verified" ? "พร้อมรับเงิน" : "ยังรับเงินไม่ได้"}</span>
        </p>
        <p className="mt-1 text-sm text-slate-500">เลขประจำตัวและเลขบัญชีเก็บแบบเข้ารหัส เอกสารเปิดดูได้เฉพาะคุณและผู้ตรวจของทีมงาน (บันทึกทุกครั้งที่เปิด) · ใช้ออกหนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ)</p>
      </div>

      <div className="flex flex-col gap-3">
        <h2 className="text-xl font-bold">1. {juristic ? "ข้อมูลนิติบุคคล" : "ข้อมูลตามบัตรประชาชน"}</h2>
        {v.kyc && (
          <p className="text-sm">
            ส่งแล้ว: {v.kyc.legal_name} · เลข …{v.kyc.tax_id_last4}{v.kyc.branch_code ? ` · สาขา ${v.kyc.branch_code}` : ""} <Badge status={v.kyc.status} />
            {v.kyc.reject_reason && <span className="mt-1 block text-red-700">เหตุผล: {v.kyc.reject_reason}</span>}
          </p>
        )}
        {v.kyc?.status !== "pending" && (
          <Editable open={v.kyc?.status !== "approved"} label="แก้ไขข้อมูล (ต้องตรวจใหม่ ระหว่างนั้นพักการโอน)">
          <ActionForm action={submitKycAction} submit={v.kyc ? "ส่งใหม่" : "ส่งตรวจ"} className="grid gap-3">
            <label className="flex flex-col gap-1"><span className="text-sm font-medium">{juristic ? "ชื่อนิติบุคคลตามหนังสือรับรอง" : "ชื่อ-นามสกุลตามบัตรประชาชน"}</span>
              <input name="legalName" required maxLength={200} className={input} /></label>
            <label className="flex flex-col gap-1"><span className="text-sm font-medium">{juristic ? "เลขทะเบียนนิติบุคคล 13 หลัก" : "เลขประจำตัวประชาชน 13 หลัก"}</span>
              <input name="taxId" required inputMode="numeric" maxLength={17} autoComplete="off" className={`${input} font-mono`} /></label>
            {juristic && (
              <div className="flex flex-wrap items-end gap-4">
                <label className="flex flex-col gap-1"><span className="text-sm font-medium">สาขา (00000 = สำนักงานใหญ่)</span>
                  <input name="branchCode" defaultValue="00000" inputMode="numeric" maxLength={5} className={`${input} w-32 font-mono`} /></label>
                <label className="flex items-center gap-2 pb-2"><input type="checkbox" name="vat" /> จดทะเบียนภาษีมูลค่าเพิ่ม</label>
              </div>
            )}
            <label className="flex flex-col gap-1"><span className="text-sm font-medium">{juristic ? "ที่อยู่ตามหนังสือรับรอง" : "ที่อยู่ตามทะเบียนบ้าน"} (ใช้ใน 50 ทวิ)</span>
              <textarea name="address" required rows={3} maxLength={500} className={input} /></label>
            <div className="grid gap-3 sm:grid-cols-2">
              {juristic ? (
                <>
                  <FileUpload name="file1" purpose="company_cert" label="หนังสือรับรองบริษัท (ไม่เกิน 6 เดือน)" />
                  <FileUpload name="file2" purpose="director_id" label="บัตรประชาชนกรรมการผู้มีอำนาจ" />
                </>
              ) : (
                <>
                  <FileUpload name="file1" purpose="id_card" label="รูปบัตรประชาชน (ด้านหน้า)" />
                  <FileUpload name="file2" purpose="selfie" label="รูปคุณถือบัตรประชาชน" />
                </>
              )}
            </div>
          </ActionForm>
          </Editable>
        )}
      </div>

      <div className="flex flex-col gap-3">
        <h2 className="text-xl font-bold">2. บัญชีธนาคารรับค่าคอม</h2>
        {v.bank && (
          <p className="text-sm">
            ส่งแล้ว: {v.bank.bank_name} …{v.bank.account_last4} · {v.bank.account_name} <Badge status={v.bank.status} />
            {v.bank.reject_reason && <span className="mt-1 block text-red-700">เหตุผล: {v.bank.reject_reason}</span>}
          </p>
        )}
        {v.approved_bank && <p className="text-sm text-amber-800">ระหว่างตรวจบัญชีใหม่ ระบบพักการโอน (บัญชีเดิม {v.approved_bank.bank_name} …{v.approved_bank.account_last4})</p>}
        {v.bank?.status !== "pending" && (
          <Editable open={v.bank?.status !== "approved"} label="เปลี่ยนบัญชี (ต้องตรวจใหม่ ระหว่างนั้นพักการโอน)">
          <ActionForm action={submitBankAction} submit={v.bank ? "เปลี่ยนบัญชี" : "ส่งตรวจ"} className="grid gap-3">
            <label className="flex flex-col gap-1"><span className="text-sm font-medium">ธนาคาร</span>
              <select name="bankCode" required className={input} defaultValue="">
                <option value="" disabled>เลือกธนาคาร</option>
                {Object.entries(BANKS).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
              </select></label>
            <label className="flex flex-col gap-1"><span className="text-sm font-medium">เลขบัญชี</span>
              <input name="accountNo" required inputMode="numeric" maxLength={20} autoComplete="off" className={`${input} font-mono`} /></label>
            <label className="flex flex-col gap-1"><span className="text-sm font-medium">ชื่อบัญชี (ต้องตรงกับชื่อในข้อ 1)</span>
              <input name="accountName" required maxLength={200} className={input} /></label>
            <FileUpload name="book" purpose="bank_book" label="รูปหน้าสมุดบัญชี" />
          </ActionForm>
          </Editable>
        )}
      </div>
    </section>
  );
}
