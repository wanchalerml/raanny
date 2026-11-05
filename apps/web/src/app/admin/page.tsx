import { redirect } from "next/navigation";
import { biseddLinkStatus, getSetting, hasRole } from "@raanny/db";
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
  const td = "px-2 py-1";
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-bold">เจ้าหน้าที่ Raanny</h1>
      <p className="mt-2 text-slate-700">{actor.email} · บทบาท: {actor.roles.join(", ")}</p>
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
      <p className="mt-8 text-sm text-slate-500">เครื่องมือแอดมินอื่นมาใน R5</p>
    </main>
  );
}
