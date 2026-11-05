import Link from "next/link";
import { redirect } from "next/navigation";
import { getMyPartner, myCommission, myPayouts, myVerification } from "@raanny/db";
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
  const [money, payouts, v] = await Promise.all([myCommission(DB, actor), myPayouts(DB, actor), myVerification(DB, actor)]);
  const td = "px-2 py-2";
  return (
    <section className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-bold">ค่าคอมและการโอน</h1>
        <p className="mt-1 text-sm text-slate-600">ปิดยอดทุกเที่ยงคืน โอนวันถัดไปหลังทีมงานอนุมัติ · หักภาษี ณ ที่จ่ายและออก 50 ทวิ ในนามบริษัท แฮชบีเอ็กซ์ โกลบอล จำกัด · {BRAND.noIncomeGuarantee}</p>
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
      <div>
        <h2 className="text-lg font-bold">การโอน</h2>
        {payouts.items.length === 0 ? <p className="mt-2 text-sm text-slate-500">ยังไม่มีการโอน</p> : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="border-b border-slate-300 text-left text-slate-600"><tr>
                <th className={td}>รอบ</th><th className={`${td} text-right`}>ค่าคอม</th><th className={`${td} text-right`}>หัก ณ ที่จ่าย</th><th className={`${td} text-right`}>ยอดโอน</th><th className={td}>สถานะ</th><th className={td}>50 ทวิ</th>
              </tr></thead>
              <tbody>
                {payouts.items.map((p) => (
                  <tr key={p.pay_date} className="border-b border-slate-100">
                    <td className={td}>{p.pay_date}</td>
                    <td className={`${td} text-right tabular-nums`}>{baht(p.gross_satang)}</td>
                    <td className={`${td} text-right tabular-nums`}>{p.wht_satang === null ? "–" : baht(p.wht_satang)}</td>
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
