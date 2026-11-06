import { redirect } from "next/navigation";
import { biseddLinkStatus, commissionOverview, getSetting, hasRole, longNegativeBalances, payoutRules } from "@raanny/db";
import { baht } from "@/lib/stats";
import { ActionForm } from "@/components/action-form";
import { releaseAction } from "./actions";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";

const bkk = (ms: number | null) => (ms ? new Date(ms + 7 * 3_600_000).toISOString().slice(0, 16).replace("T", " ") : "–");

// SPEC-D1 FR-R01f: staff landing page. R2 adds the state of the connection with Bisedd (IC-03, IC-04, FR-R56).
// The other admin tools arrive in R5.
export default async function AdminHome() {
  const { actor } = await requireViewer("/admin");
  if (actor.kind !== "staff") redirect("/app");
  const { DB } = await getEnv();
  const [signup, testSales] = await Promise.all([
    getSetting<string>(DB, actor, "partner_signup"), getSetting<boolean>(DB, actor, "count_test_sales"),
  ]);
  const link = hasRole(actor, "reviewer") ? await biseddLinkStatus(DB, actor) : null;
  const money = hasRole(actor, "reviewer") ? await commissionOverview(DB, actor) : null;
  // brand-06: balances below zero for a long time (refunds after payout) — a flag, nothing is collected
  const negative = hasRole(actor, "admin") ? await longNegativeBalances(DB, actor, (await payoutRules(DB, actor)).negative_alert_days) : [];
  const td = "px-2 py-1";
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-bold">เจ้าหน้าที่ Raanny</h1>
      <p className="mt-2 text-slate-700">{actor.email} · บทบาท: {actor.roles.join(", ")}</p>
      {hasRole(actor, "reviewer") && <p className="mt-4"><a href="/admin/review" className="underline">คิวตรวจยืนยันตัวตน / บัญชีธนาคาร</a></p>}
      {(hasRole(actor, "reviewer") || hasRole(actor, "payout_approver")) && <p className="mt-2"><a href="/admin/payouts" className="underline">รอบจ่ายค่าคอม</a></p>}
      {hasRole(actor, "reviewer") && <p className="mt-2"><a href="/admin/partners" className="underline">พาร์ทเนอร์ (ขอให้แก้ · ระงับ · ปรับยอด)</a></p>}
      {hasRole(actor, "reviewer") && <p className="mt-2"><a href="/admin/conversions" className="underline">Conversion (ทุกโปรแกรม · ยืนยันด้วยมือ)</a></p>}
      {hasRole(actor, "admin") && (
        <p className="mt-2 flex flex-wrap gap-4">
          <a href="/admin/kit" className="underline">สื่อและสคริปต์</a>
          <a href="/admin/settings" className="underline">ค่าตั้งและชุดอัตรา</a>
          <a href="/admin/report" className="underline">รายงานกำไร</a>
          <a href="/admin/programs" className="underline">โปรแกรม</a>
        </p>
      )}
      {negative.length > 0 && (
        <div className="mt-4 rounded-lg bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">ยอดติดลบค้างนาน (brand-06 · ไม่ทวงเงินคืน ตรวจว่าควรปรับยอดหรือไม่)</p>
          <ul className="mt-1">{negative.map((n) => <li key={n.partner_id}>{n.display_name}: {baht(n.balance_satang)} บาท ตั้งแต่ {n.negative_since}</li>)}</ul>
        </div>
      )}
      <p className="mt-4 text-slate-700">การรับสมัครพาร์ทเนอร์: <span className="font-mono">{signup}</span> · นับยอดซื้อโหมดทดสอบ: <span className="font-mono">{String(testSales ?? false)}</span></p>

      {link && (
        <section className="mt-8 flex flex-col gap-4">
          <h2 className="text-xl font-bold">การเชื่อมต่อกับ Bisedd</h2>
          <p className="text-sm text-slate-700">
            webhook ล่าสุด: {bkk(link.last_event_at)} · เหตุการณ์: {Object.entries(link.events).map(([k, v]) => `${k} ${v}`).join(" · ") || "ยังไม่มี"}
            {" "}· ยอดซื้อที่ยังไม่รู้พาร์ทเนอร์: {link.unattributed_sales} · ลูกค้าที่รหัสไม่ใช่ของ Raanny: {link.unknown_code_customers}
          </p>
          <div>
            <h3 className="font-semibold">ตรวจทานกับ Bisedd ทุกคืน (IC-04)</h3>
            {link.reconcile.length === 0 ? <p className="text-sm text-slate-500">ยังไม่เคยรัน (รันทุกวัน 00:10 น.)</p> : (
              <table className="mt-2 w-full text-sm">
                <thead className="text-left text-slate-600"><tr><th className={td}>วัน</th><th className={td}>ผล</th><th className={td}>Bisedd ซื้อ/คืน</th><th className={td}>เพิ่ม</th><th className={td}>รายละเอียด</th></tr></thead>
                <tbody>
                  {link.reconcile.map((r) => (
                    <tr key={`${r.day}-${r.at}`} className={r.status === "ok" ? "" : "bg-red-50"}>
                      <td className={td}>{r.day}</td><td className={td}>{r.status}</td><td className={td}>{r.remote_payments}/{r.remote_refunds}</td>
                      <td className={td}>{r.added}</td><td className={`${td} break-all font-mono text-xs`}>{r.detail === "{}" ? "" : r.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {link.problems.length > 0 && (
            <div>
              <h3 className="font-semibold">เหตุการณ์ที่ค้าง/ล้ม</h3>
              <table className="mt-2 w-full text-sm">
                <thead className="text-left text-slate-600"><tr><th className={td}>รับเมื่อ</th><th className={td}>ชนิด</th><th className={td}>สถานะ</th><th className={td}>ครั้ง</th><th className={td}>ผล</th></tr></thead>
                <tbody>
                  {link.problems.map((p) => (
                    <tr key={p.event_id}><td className={td}>{bkk(p.received_at)}</td><td className={td}>{p.type}</td><td className={td}>{p.status}</td><td className={td}>{p.attempts}</td><td className={`${td} text-xs`}>{p.result}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      {money && (
        <section className="mt-8 flex flex-col gap-3">
          <h2 className="text-xl font-bold">ค่าคอม (R3)</h2>
          <p className="text-sm text-slate-700">
            ยอดค้างจ่ายพาร์ทเนอร์ทั้งหมด {baht(money.owed_satang)} บาท · ปิดยอดล่าสุด {money.last_done ? `${money.last_done.day} (${money.last_done.partners} คน)` : "–"}
            {money.open_days.length > 0 && <> · ยังไม่ปิด: {money.open_days.join(", ")}</>}
          </p>
          {money.held.length > 0 && (
            <table className="w-full text-sm">
              <thead className="text-left text-slate-600"><tr><th className={td}>วันปิดยอด</th><th className={td}>พาร์ทเนอร์</th><th className={`${td} text-right`}>ยอด</th><th className={`${td} text-right`}>ค่าคอม</th><th className={td}>เหตุที่พัก (FR-R27)</th><th className={td}></th></tr></thead>
              <tbody>
                {money.held.map((h) => (
                  <tr key={`${h.partner_id}-${h.close_date}`} className="bg-amber-50">
                    <td className={td}>{h.close_date}</td><td className={td}>{h.display_name}</td>
                    <td className={`${td} text-right tabular-nums`}>{baht(h.pool_satang)}</td><td className={`${td} text-right tabular-nums`}>{baht(h.commission_satang)}</td>
                    <td className={td}>{h.held_reason.split(",").map((r) => ({ large: "ยอดสูงผิดปกติ", first: "ค่าคอมครั้งแรก", dispute: "มีข้อโต้แย้ง" })[r] ?? r).join(" · ")}</td>
                    <td className={td}>
                      <ActionForm action={releaseAction} submit="ปล่อยยอด" className="flex flex-col gap-1">
                        <input type="hidden" name="run" value={h.id} />
                        <input name="note" required minLength={3} maxLength={300} placeholder="เหตุผล" className="rounded-md border border-slate-300 px-2 py-1 text-sm" />
                      </ActionForm>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="text-xs text-slate-500">ปล่อยยอดแล้ว พาร์ทเนอร์จะอยู่ในรอบจ่ายถัดไป (ถ้ายืนยันตัวตนและบัญชีผ่าน)</p>
        </section>
      )}
      
    </main>
  );
}
