import Link from "next/link";
import { redirect } from "next/navigation";
import { getMyPartner, listMyLinks, myFunnel } from "@raanny/db";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";
import { lastDays } from "@/lib/server/landing-view";
import { BRAND } from "@/lib/brand";
import { dailySeries, Funnel, Sparkline } from "@/components/charts";
import { baht, groupStats, pickRange, totalStats, type LinkInfo, type StatsView } from "@/lib/stats";

const VIEWS: { key: StatsView; label: string }[] = [
  { key: "link", label: "ตามลิงก์" }, { key: "platform", label: "ตามแพลตฟอร์ม" }, { key: "day", label: "ตามวัน" },
];

// FR-R40–R41: clicks → sign-ups → first purchases → sales → (commission from R3), per link / platform / day.
export default async function StatsPage({ searchParams }: PageProps<"/app/stats">) {
  const { actor } = await requireViewer("/app/stats");
  const { DB } = await getEnv();
  if (!(await getMyPartner(DB, actor))) redirect("/app");
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
  const { from, to } = pickRange({ from: one(sp.from), to: one(sp.to) }, lastDays(1).to);
  const view: StatsView = VIEWS.some((v) => v.key === one(sp.view)) ? (one(sp.view) as StatsView) : "link";
  const [rows, links] = await Promise.all([myFunnel(DB, actor, from, to), listMyLinks(DB, actor, { includeArchived: true })]);
  const linkMap = new Map<string, LinkInfo>(links.map((l) => [l.id, { id: l.id, slug: l.slug, platform: l.platform }]));
  const lines = groupStats(rows, view, linkMap);
  const total = totalStats(lines);
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  const clickSeries = days <= 400 ? dailySeries(rows.map((r) => ({ day: r.day, value: r.unique_clicks })), from, to) : [];
  const salesSeries = days <= 400 ? dailySeries(rows.map((r) => ({ day: r.day, value: r.sales_satang - r.refunds_satang })), from, to) : [];
  const q = (v: StatsView) => `/app/stats?${new URLSearchParams({ from, to, view: v })}`;
  const th = "px-2 py-2 text-right font-medium";
  const td = "px-2 py-2 text-right tabular-nums";
  return (
    <section className="flex flex-col gap-6">
      <div>
        <span className="eyebrow"><span className="eyebrow-dot" />Analytics · {from} → {to}</span>
        <h1 className="mt-3 text-3xl font-bold">สถิติ</h1>
        <p className="mt-1 text-sm text-slate-600">ยอดซื้อเป็นเงินที่ลูกค้าจ่ายจริง ก่อน VAT หลังส่วนลด รวมทุกโปรแกรม · ไม่แสดงชื่อลูกค้า · {BRAND.noIncomeGuarantee}</p>
      </div>
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">ตั้งแต่<input type="date" name="from" defaultValue={from} className="rounded-md border border-slate-300 px-2 py-1" /></label>
        <label className="flex flex-col gap-1 text-sm">ถึง<input type="date" name="to" defaultValue={to} className="rounded-md border border-slate-300 px-2 py-1" /></label>
        <input type="hidden" name="view" value={view} />
        <button className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 pointer-coarse:px-5">ดู</button>
        <a href={`/app/stats/export?${new URLSearchParams({ from, to })}`} className="text-sm underline">ส่งออก CSV</a>
      </form>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="glass p-5 lg:col-span-1">
          <p className="text-sm font-semibold">เส้นทางลูกค้า</p>
          <div className="mt-4">
            <Funnel steps={[
              { label: "คลิก (ไม่ซ้ำ)", value: total.unique_clicks },
              { label: "สมัคร Bisedd", value: total.signups },
              { label: "ซื้อครั้งแรก", value: total.first_purchases },
            ]} />
          </div>
        </div>
        <div className="glass p-5">
          <p className="text-xs text-slate-500">ผู้ชมไม่ซ้ำต่อวัน</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{total.unique_clicks.toLocaleString("th-TH")}</p>
          {clickSeries.length > 0 && <Sparkline values={clickSeries} label="ผู้ชมไม่ซ้ำต่อวัน" />}
        </div>
        <div className="glass p-5">
          <p className="text-xs text-slate-500">ยอดซื้อสุทธิต่อวัน (บาท)</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{baht(total.sales_satang - total.refunds_satang)}</p>
          {salesSeries.length > 0 && <Sparkline values={salesSeries} label="ยอดซื้อสุทธิต่อวัน" />}
        </div>
      </div>
      <nav className="flex gap-1 text-sm" aria-label="มุมมอง">
        {VIEWS.map((v) => (
          <Link key={v.key} href={q(v.key)} className="nav-pill" aria-current={v.key === view ? "page" : undefined}>{v.label}</Link>
        ))}
      </nav>
      <div className="glass scroll-x overflow-x-auto p-2">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="border-b border-slate-300 text-slate-600">
            <tr>
              <th className="px-2 py-2 text-left font-medium">{view === "day" ? "วัน" : view === "platform" ? "แพลตฟอร์ม" : "ที่มา"}</th>
              <th className={th}>คลิก (ไม่ซ้ำ)</th><th className={th}>สมัคร</th><th className={th}>ซื้อครั้งแรก</th>
              <th className={th}>ยอดซื้อ (บาท)</th><th className={th}>คืนเงิน (บาท)</th><th className={th}>ค่าคอม* (บาท)</th>
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 && (
              <tr><td colSpan={7} className="px-2 py-6 text-center text-slate-500">ยังไม่มีข้อมูลในช่วงนี้</td></tr>
            )}
            {lines.map((l) => (
              <tr key={l.group} className="border-b border-slate-100">
                <td className="px-2 py-2">{l.label}</td>
                <td className={td}>{l.clicks} ({l.unique_clicks})</td><td className={td}>{l.signups}</td><td className={td}>{l.first_purchases}</td>
                <td className={td}>{baht(l.sales_satang)}</td><td className={td}>{l.refunds_satang ? baht(l.refunds_satang) : "–"}</td>
                <td className={td}>{l.commission_satang ? baht(l.commission_satang) : "–"}</td>
              </tr>
            ))}
          </tbody>
          {lines.length > 0 && (
            <tfoot className="border-t border-slate-300 font-semibold">
              <tr>
                <td className="px-2 py-2">รวม</td>
                <td className={td}>{total.clicks} ({total.unique_clicks})</td><td className={td}>{total.signups}</td><td className={td}>{total.first_purchases}</td>
                <td className={td}>{baht(total.sales_satang)}</td><td className={td}>{total.refunds_satang ? baht(total.refunds_satang) : "–"}</td>
                <td className={td}>{total.commission_satang ? baht(total.commission_satang) : "–"}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <ul className="list-disc space-y-1 pl-5 text-xs text-slate-500">
        <li>คลิก = คนเปิดลิงก์แนะนำ (ไม่ซ้ำ = นับคนเดิมวันละครั้ง ไม่นับ bot) · สมัคร = องค์กรใหม่ใน Bisedd ที่ใช้รหัสของคุณ</li>
        <li>&quot;รหัสพูด/พิมพ์เอง&quot; = ผู้สมัครพิมพ์รหัสเองโดยไม่ได้กดลิงก์ · &quot;ซื้อส่วนตัว&quot; = องค์กรที่คุณยืนยันว่าเป็นของคุณเอง (นับรวมยอดเหมือนกัน)</li>
        <li>*ค่าคอมแยกตามลิงก์เป็นยอดประมาณ (ยอดซื้อของรายการนั้น × อัตราของวันที่ปิดยอด) ยอดที่ได้จริงดูที่หน้าภาพรวม · ข้อมูลการซื้อมาจาก Bisedd อาจช้าไม่กี่นาที และตรวจทานกับ Bisedd ทุกคืน</li>
      </ul>
    </section>
  );
}
