import Link from "next/link";
import { redirect } from "next/navigation";
import { getMyPartner, myCommission, myPayouts, myProgramEarnings, myVerification, payoutRules } from "@raanny/db";
import { ActionForm } from "@/components/action-form";
import { FileUpload } from "@/components/file-upload";
import { taxInvoiceAction } from "../actions";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";
import { BRAND } from "@/lib/brand";
import { baht } from "@/lib/stats";

const STATUS: Record<string, string> = {
  draft: "รอคำนวณภาษี", priced: "รออนุมัติ", approved: "อนุมัติแล้ว รอโอน", paid: "โอนแล้ว", failed: "โอนไม่สำเร็จ (ยอดกลับเข้าบัญชีค่าคอม)", void: "ยกเลิก",
};
const bkk = (ms: number) => new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10);

// FR-R36: carried sales (with expiry), owed, held, paid, 50 ทวิ, yearly totals. No promise of income anywhere.
export default async function EarningsPage() {
  const { actor } = await requireViewer("/app/earnings");
  const { DB } = await getEnv();
  if (!(await getMyPartner(DB, actor))) redirect("/app");
  const [money, payouts, v, rules, byProgram] = await Promise.all([myCommission(DB, actor), myPayouts(DB, actor), myVerification(DB, actor), payoutRules(DB, actor), myProgramEarnings(DB, actor)]);
  const invoices = payouts.items.filter((p) => p.needs_tax_invoice);
  const input = "rounded-md border border-slate-300 px-2 py-1 text-sm";
  const td = "px-2 py-2";
  return (
    <section className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-bold">ค่าคอมและการโอน</h1>
        <p className="mt-1 text-sm text-slate-600">ปิดยอดทุกเที่ยงคืน โอนวันถัดไปหลังทีมงานอนุมัติ · หักภาษี ณ ที่จ่ายและออก 50 ทวิ ในนามบริษัท แฮชบีเอ็กซ์ โกลบอล จำกัด · {BRAND.noIncomeGuarantee}</p>
        <p className="mt-1 text-sm text-slate-600">ค่าคอมเข้ารอบโอนเมื่อครบ {rules.hold_days} วันหลังวันปิดยอด (เผื่อการคืนเงิน) · โอนครั้งละไม่ต่ำกว่า {baht(rules.min_satang)} บาท ต่ำกว่านั้นรวมไปรอบถัดไป · ค่าธรรมเนียมโอนบริษัทออกเอง</p>
      </div>
      {v.partner_status !== "verified" && (
        <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900">ยังโอนให้ไม่ได้: ต้องยืนยันตัวตนและบัญชีธนาคารให้ผ่านก่อน — <Link href="/app/verify" className="underline">ไปยืนยันตัวตน</Link> · ค่าคอมยังสะสมไว้ตามปกติ</p>
      )}
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="rounded-lg border border-slate-200 p-4"><dt className="text-sm text-slate-500">รอโอน (บาท)</dt><dd className="mt-1 text-xl font-bold tabular-nums">{baht(Math.max(money.balance_satang, 0))}</dd></div>
        <div className="rounded-lg border border-slate-200 p-4"><dt className="text-sm text-slate-500">รอทีมงานตรวจ (บาท)</dt><dd className="mt-1 text-xl font-bold tabular-nums">{baht(money.held_satang)}</dd></div>
        <div className="rounded-lg border border-slate-200 p-4"><dt className="text-sm text-slate-500">ยอดซื้อที่รอรวม (บาท)</dt><dd className="mt-1 text-xl font-bold tabular-nums">{baht(money.pool_satang)}</dd></div>
        <div className="rounded-lg border border-slate-200 p-4"><dt className="text-sm text-slate-500">หักคืนจากการคืนเงิน (บาท)</dt><dd className="mt-1 text-xl font-bold tabular-nums">{baht(money.clawback_satang)}</dd></div>
      </dl>
      {byProgram.length > 1 && (
        <div className="glass p-5">
          <h2 className="text-lg font-bold">แยกตามโปรแกรม</h2>
          <p className="mt-1 text-xs text-slate-500">ค่าแนะนำสุทธิ (หลังหักคืน) ที่เข้าบัญชีแล้วของแต่ละโปรแกรม · โอนรวมเป็นยอดเดียว</p>
          <ul className="mt-3 divide-y divide-white/5 text-sm">
            {byProgram.map((p) => (
              <li key={p.program_id} className="flex justify-between py-2"><span className="text-slate-700">{p.name}{p.conversions > 0 && <span className="ml-2 text-xs text-slate-500">{p.conversions} รายการ</span>}</span><span className="tabular-nums font-semibold">{baht(p.earned_satang)}</span></li>
            ))}
          </ul>
        </div>
      )}
      {money.balance_satang < 0 && <p className="text-sm text-slate-700">ยอดติดลบ {baht(-money.balance_satang)} บาท จากการคืนเงินหลังโอนแล้ว จะหักจากค่าคอมรอบถัดไป</p>}
      {money.pool.length > 0 && (
        <div>
          <h2 className="text-lg font-bold">ยอดซื้อที่รอรวมให้ถึง {baht(money.min_satang)} บาท</h2>
          <ul className="mt-2 divide-y divide-slate-100 text-sm">
            {money.pool.map((s, i) => (
              <li key={`${s.sale_date}-${i}`} className="flex justify-between py-1"><span>ซื้อ {s.sale_date}{s.is_self && " · ซื้อส่วนตัว"}</span><span className="tabular-nums">{baht(s.amount_satang)} · หมดอายุหลังปิดยอด {s.last_close}</span></li>
            ))}
          </ul>
        </div>
      )}
      {invoices.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4">
          <h2 className="text-lg font-bold">ส่งใบกำกับภาษีก่อนรับโอน</h2>
          <p className="mt-1 text-sm text-slate-700">คุณจดทะเบียนภาษีมูลค่าเพิ่ม: ออกใบกำกับภาษีในนาม บริษัท แฮชบีเอ็กซ์ โกลบอล จำกัด ตามยอดค่าคอม + VAT ด้านล่าง แล้วแนบที่นี่ ทีมงานจะโอนหลังได้รับ</p>
          {invoices.map((p) => (
            <ActionForm key={p.id} action={taxInvoiceAction} submit={p.tax_invoice_no ? "ส่งใหม่" : "ส่งใบกำกับภาษี"} className="mt-3 grid gap-2 sm:grid-cols-2">
              <p className="text-sm sm:col-span-2">รอบ {p.pay_date}: ค่าคอม {baht(p.gross_satang)} + VAT {baht(p.vat_satang ?? 0)} บาท{p.tax_invoice_no && <span className="text-green-700"> · ส่งแล้ว {p.tax_invoice_no} ลว. {p.tax_invoice_date}</span>}</p>
              <input type="hidden" name="item" value={p.id} />
              <label className="flex flex-col gap-1 text-sm"><span className="font-medium">เลขที่ใบกำกับภาษี</span><input name="number" required maxLength={40} className={input} /></label>
              <label className="flex flex-col gap-1 text-sm"><span className="font-medium">วันที่</span><input name="date" type="date" required className={input} /></label>
              <div className="sm:col-span-2"><FileUpload name="file" purpose="tax_invoice" label="ไฟล์ใบกำกับภาษี (PDF หรือรูป)" /></div>
            </ActionForm>
          ))}
        </div>
      )}
      <div>
        <h2 className="text-lg font-bold">การโอน</h2>
        {payouts.items.length === 0 ? <p className="mt-2 text-sm text-slate-500">ยังไม่มีการโอน</p> : (
          <div className="mt-2 scroll-x overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="border-b border-slate-300 text-left text-slate-600"><tr>
                <th className={td}>รอบ</th><th className={`${td} text-right`}>ค่าคอม</th><th className={`${td} text-right`}>หัก ณ ที่จ่าย</th>{payouts.items.some((p) => p.vat_satang) && <th className={`${td} text-right`}>VAT</th>}<th className={`${td} text-right`}>ยอดโอน</th><th className={td}>สถานะ</th><th className={td}>50 ทวิ</th>
              </tr></thead>
              <tbody>
                {payouts.items.map((p) => (
                  <tr key={p.id} className="border-b border-slate-100">
                    <td className={td}>{p.pay_date}</td>
                    <td className={`${td} text-right tabular-nums`}>{baht(p.gross_satang)}</td>
                    <td className={`${td} text-right tabular-nums`}>{p.wht_satang === null ? "–" : baht(p.wht_satang)}</td>
                    {payouts.items.some((x) => x.vat_satang) && <td className={`${td} text-right tabular-nums`}>{p.vat_satang ? baht(p.vat_satang) : "–"}</td>}
                    <td className={`${td} text-right tabular-nums`}>{p.net_satang === null ? "–" : baht(p.net_satang)}</td>
                    <td className={td}>{STATUS[p.status] ?? p.status}{p.paid_at ? ` ${bkk(p.paid_at)}` : ""}</td>
                    <td className={td}>{p.wht_pdf_url ? <a href={p.wht_pdf_url} className="underline" rel="noopener noreferrer">{p.wht_cert_no ?? "ดาวน์โหลด"}</a> : p.wht_cert_no ?? "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2 text-xs text-slate-500">ลิงก์ 50 ทวิ ใช้ได้ 7 วันหลังออก ถ้าหมดอายุติดต่อทีมงานเพื่อขอใหม่</p>
      </div>
      {payouts.years.length > 0 && (
        <div>
          <h2 className="text-lg font-bold">สรุปรายปี (สำหรับยื่นภาษี)</h2>
          <ul className="mt-2 text-sm">
            {payouts.years.map((y) => <li key={y.year}>ปี {Number(y.year) + 543}: ค่าคอม {baht(y.gross)} · ถูกหัก ณ ที่จ่าย {baht(y.wht)} · ได้รับ {baht(y.net)} บาท</li>)}
          </ul>
        </div>
      )}
    </section>
  );
}
