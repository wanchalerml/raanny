import { redirect } from "next/navigation";
import { getMyPartner, myCustomers } from "@raanny/db";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";
import { BRAND } from "@/lib/brand";
import { baht } from "@/lib/stats";
import { SelfButton } from "./self-button";

// FR-R42: customers as "ลูกค้า #n" — never a business name (no consent in the contract with Bisedd yet).
export default async function CustomersPage() {
  const { actor } = await requireViewer("/app/customers");
  const { DB } = await getEnv();
  if (!(await getMyPartner(DB, actor))) redirect("/app");
  const customers = await myCustomers(DB, actor);
  const td = "px-2 py-2";
  return (
    <section className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold">ลูกค้าที่คุณแนะนำ</h1>
        <p className="mt-1 text-sm text-slate-600">องค์กรใน Bisedd ที่สมัครด้วยรหัสของคุณ · ไม่แสดงชื่อองค์กร · ยอดซื้อหลังหักคืนเงิน ก่อน VAT · {BRAND.noIncomeGuarantee}</p>
      </div>
      {customers.length === 0 ? (
        <p className="rounded-lg bg-slate-50 p-4 text-slate-600">ยังไม่มีลูกค้า เมื่อมีคนสมัคร Bisedd ด้วยลิงก์หรือรหัสของคุณ จะขึ้นที่นี่</p>
      ) : (
        <div className="scroll-x overflow-x-auto">
          <table className="w-full min-w-[600px] text-sm">
            <thead className="border-b border-slate-300 text-left text-slate-600">
              <tr>
                <th className={`${td} font-medium`}>ลูกค้า</th><th className={`${td} font-medium`}>มาจาก</th><th className={`${td} font-medium`}>วันสมัคร</th>
                <th className={`${td} font-medium`}>ซื้อครั้งแรก</th><th className={`${td} text-right font-medium`}>ยอดซื้อรวม (บาท)</th>
                <th className={`${td} font-medium`}>ผูกถึง</th><th className={td}></th>
              </tr>
            </thead>
            <tbody>
              {customers.map((c) => (
                <tr key={c.customer_ref} className="border-b border-slate-100">
                  <td className={td}>ลูกค้า #{c.n}{c.is_self && <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs">ซื้อส่วนตัว</span>}</td>
                  <td className={td}>{c.via === "code" ? "รหัสพูด/พิมพ์เอง" : c.link_slug ?? "หน้าแนะนำหลัก"}</td>
                  <td className={td}>{c.signup_day}</td>
                  <td className={td}>{c.first_purchase_day ?? "–"}</td>
                  <td className={`${td} text-right tabular-nums`}>{baht(c.net_sales_satang)}</td>
                  <td className={td}>{c.bound_until ? new Date(c.bound_until + 7 * 3_600_000).toISOString().slice(0, 10) : "ไม่มีวันสิ้นสุด"}</td>
                  <td className={td}>{!c.is_self && <SelfButton customerRef={c.customer_ref} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-slate-500">
        ถ้าองค์กรไหนเป็นของคุณเอง (สมัคร Bisedd ด้วยรหัสตัวเอง) กด &quot;เป็นของฉัน&quot; — ยอดยังนับรวมเหมือนเดิม แต่แยกแถว &quot;ซื้อส่วนตัว&quot; ในสถิติ และใช้ในรายงานภาษี · กดแล้วแก้คืนเองไม่ได้ ถ้ากดผิดติดต่อทีมงาน
      </p>
    </section>
  );
}
