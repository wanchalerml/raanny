import Link from "next/link";
import { redirect } from "next/navigation";
import { hasRole, profitReport } from "@raanny/db";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";
import { lastDays } from "@/lib/server/landing-view";
import { baht, pickRange } from "@/lib/stats";

const pct = (part: number, whole: number) => (whole > 0 ? `${((part * 100) / whole).toFixed(1)}%` : "–");

// FR-R48: sales vs commission per partner (own purchases apart) and per day/month, from the ledger itself.
export default async function ReportPage({ searchParams }: PageProps<"/admin/report">) {
  const { actor } = await requireViewer("/admin/report");
  if (actor.kind !== "staff" || !hasRole(actor, "admin")) redirect("/admin");
  const { DB } = await getEnv();
  const sp = await searchParams;
  const one = (x: string | string[] | undefined) => (typeof x === "string" ? x : undefined);
  const { from, to } = pickRange({ from: one(sp.from), to: one(sp.to) }, lastDays(1).to);
  const r = await profitReport(DB, actor, from, to);
  const months = new Map<string, { sales: number; commission: number; clawback: number; paid: number }>();
  for (const d of r.days) {
    const m = months.get(d.day.slice(0, 7)) ?? { sales: 0, commission: 0, clawback: 0, paid: 0 };
    m.sales += d.sales_satang; m.commission += d.commission_satang; m.clawback += d.clawback_satang; m.paid += d.paid_satang;
    months.set(d.day.slice(0, 7), m);
  }
  const total = r.partners.reduce((t, p) => ({ sales: t.sales + p.sales_satang, self: t.self + p.self_sales_satang, commission: t.commission + p.commission_satang - p.clawback_satang + p.adjustment_satang }), { sales: 0, self: 0, commission: 0 });
  const td = "px-2 py-1 text-right tabular-nums";
  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <p className="text-sm"><Link href="/admin" className="underline">← เจ้าหน้าที่</Link></p>
      <h1 className="mt-2 text-2xl font-bold">รายงานกำไรต่อพาร์ทเนอร์</h1>
      <form method="get" className="mt-3 flex flex-wrap items-end gap-2 text-sm">
        <label className="flex flex-col gap-1">ตั้งแต่<input type="date" name="from" defaultValue={from} className="rounded-md border border-slate-300 px-2 py-1" /></label>
        <label className="flex flex-col gap-1">ถึง<input type="date" name="to" defaultValue={to} className="rounded-md border border-slate-300 px-2 py-1" /></label>
        <button className="rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white pointer-coarse:px-5">ดู</button>
      </form>
      <p className="mt-3 text-sm text-slate-700">ยอดซื้อ (ก่อน VAT หลังคืนเงิน, ไม่รวมโหมดทดสอบ) {baht(total.sales)} · ซื้อส่วนตัว {baht(total.self)} · ค่าคอมสุทธิ {baht(total.commission)} ({pct(total.commission, total.sales)})</p>
      <div className="mt-4 scroll-x overflow-x-auto">
        <table className="w-full min-w-[700px] text-sm">
          <thead className="border-b border-slate-300 text-slate-600"><tr>
            <th className="px-2 py-1 text-left">พาร์ทเนอร์</th><th className={td}>ยอดซื้อ</th><th className={td}>ซื้อส่วนตัว</th><th className={td}>ค่าคอม</th><th className={td}>หักคืน</th><th className={td}>ปรับยอด</th><th className={td}>สัดส่วน</th><th className={td}>โอนแล้ว</th>
          </tr></thead>
          <tbody>
            {r.partners.map((p) => (
              <tr key={p.partner_id} className="border-b border-slate-100">
                <td className="px-2 py-1">{p.display_name}</td><td className={td}>{baht(p.sales_satang)}</td><td className={td}>{baht(p.self_sales_satang)}</td>
                <td className={td}>{baht(p.commission_satang)}</td><td className={td}>{baht(p.clawback_satang)}</td><td className={td}>{baht(p.adjustment_satang)}</td>
                <td className={td}>{pct(p.commission_satang - p.clawback_satang, p.sales_satang)}</td><td className={td}>{baht(p.paid_satang)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2 className="mt-8 text-xl font-bold">รายเดือน</h2>
      <table className="mt-2 w-full text-sm">
        <thead className="border-b border-slate-300 text-slate-600"><tr><th className="px-2 py-1 text-left">เดือน</th><th className={td}>ยอดซื้อ</th><th className={td}>ค่าคอม</th><th className={td}>หักคืน</th><th className={td}>โอนแล้ว</th></tr></thead>
        <tbody>{[...months.entries()].map(([m, x]) => (
          <tr key={m} className="border-b border-slate-100"><td className="px-2 py-1">{m}</td><td className={td}>{baht(x.sales)}</td><td className={td}>{baht(x.commission)}</td><td className={td}>{baht(x.clawback)}</td><td className={td}>{baht(x.paid)}</td></tr>
        ))}</tbody>
      </table>
      <h2 className="mt-8 text-xl font-bold">รายวัน</h2>
      <table className="mt-2 w-full text-sm">
        <thead className="border-b border-slate-300 text-slate-600"><tr><th className="px-2 py-1 text-left">วัน</th><th className={td}>ยอดซื้อ</th><th className={td}>ค่าคอม</th><th className={td}>หักคืน</th><th className={td}>โอนแล้ว</th></tr></thead>
        <tbody>{r.days.map((d) => (
          <tr key={d.day} className="border-b border-slate-100"><td className="px-2 py-1">{d.day}</td><td className={td}>{baht(d.sales_satang)}</td><td className={td}>{baht(d.commission_satang)}</td><td className={td}>{baht(d.clawback_satang)}</td><td className={td}>{baht(d.paid_satang)}</td></tr>
        ))}</tbody>
      </table>
    </main>
  );
}
