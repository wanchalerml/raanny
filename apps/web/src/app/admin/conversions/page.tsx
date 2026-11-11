import Link from "next/link";
import { redirect } from "next/navigation";
import { hasRole, listConversions, listPartners, listPrograms } from "@raanny/db";
import { ActionForm } from "@/components/action-form";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";
import { baht } from "@/lib/stats";
import { confirmConversionAction, reverseConversionAction } from "../actions";

const STATUS: Record<string, string> = {
  credited: "เข้าบัญชีแล้ว", zero: "ไม่มีค่าแนะนำ", not_attributed: "ไม่พบผู้แนะนำ", not_enrolled: "ไม่ได้เข้าร่วมโปรแกรม",
  program_inactive: "โปรแกรมปิดอยู่", reversed: "ยกเลิกแล้ว",
};

// M1 (FR-R74): conversions of every program; admins confirm those of "manual" programs (cars-rental, platform-build).
export default async function AdminConversionsPage() {
  const { actor } = await requireViewer("/admin/conversions");
  if (actor.kind !== "staff" || !hasRole(actor, "reviewer")) redirect("/admin");
  const { DB } = await getEnv();
  const isAdmin = hasRole(actor, "admin");
  const [rows, programs, partners] = await Promise.all([listConversions(DB, actor), listPrograms(DB, actor), listPartners(DB, actor)]);
  const manual = programs.filter((p) => p.source_kind === "manual" && p.status === "active");
  const name = new Map(programs.map((p) => [p.id, p.name]));
  const input = "rounded-md border border-slate-300 px-2 py-1 text-sm";
  const td = "px-2 py-1";
  return (
    <main className="mx-auto max-w-5xl px-4 py-10">
      <p className="text-sm"><Link href="/admin" className="underline">← เจ้าหน้าที่</Link></p>
      <h1 className="mt-2 text-2xl font-bold">Conversion</h1>
      <p className="mt-1 text-sm text-slate-600">จาก Partner API 2026-12 และการยืนยันด้วยมือ · ค่าแนะนำคิดตามกติกาของโปรแกรม ณ เวลาที่บันทึก · ยกเลิก = หักคืนเท่าที่เคยให้</p>
      {isAdmin && (
        <section className="glass mt-6 p-4">
          <h2 className="font-semibold">ยืนยัน conversion ด้วยมือ</h2>
          {manual.length === 0 ? <p className="mt-2 text-sm text-slate-500">ยังไม่มีโปรแกรมแบบยืนยันด้วยมือที่เปิดอยู่ (เปิดที่ <Link href="/admin/programs" className="underline">โปรแกรม</Link>)</p> : (
            <ActionForm action={confirmConversionAction} submit="ยืนยันและบันทึกค่าแนะนำ" sticky className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-4">
              <label className="flex flex-col gap-1 text-xs">โปรแกรม<select name="program" className={input}>{manual.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
              <label className="flex flex-col gap-1 text-xs">พาร์ทเนอร์<select name="partner" className={input}>{partners.map((p) => <option key={p.id} value={p.id}>{p.display_name} ({p.primary_code})</option>)}</select></label>
              <label className="flex flex-col gap-1 text-xs">ชนิด<select name="kind" className={input} defaultValue="order"><option value="order">คำสั่งซื้อ</option><option value="signup">สมัคร</option><option value="lead">ผู้สนใจ</option></select></label>
              <label className="flex flex-col gap-1 text-xs">เลขอ้างอิง (ไม่ซ้ำในโปรแกรม)<input name="ref" required maxLength={80} placeholder="PB-2611-01-deposit" className={input} /></label>
              <label className="flex flex-col gap-1 text-xs">รหัสลูกค้า (ไม่บังคับ)<input name="customer" maxLength={64} className={input} /></label>
              <label className="flex flex-col gap-1 text-xs">ยอดก่อน VAT (บาท)<input name="amount" inputMode="decimal" defaultValue="0" className={input} /></label>
              <label className="flex flex-col gap-1 text-xs">แพ็ก (เช่น S/M/L)<input name="package" maxLength={20} className={input} /></label>
              <label className="flex flex-col gap-1 text-xs">งวด (deposit/delivery)<input name="stage" maxLength={20} className={input} /></label>
            </ActionForm>
          )}
        </section>
      )}
      <div className="glass mt-6 scroll-x overflow-x-auto p-2">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="text-left text-slate-600"><tr><th className={td}>วัน</th><th className={td}>โปรแกรม</th><th className={td}>อ้างอิง</th><th className={td}>พาร์ทเนอร์</th><th className={`${td} text-right`}>ยอด</th><th className={`${td} text-right`}>ค่าแนะนำ</th><th className={td}>สถานะ</th><th className={td}></th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={8} className="px-2 py-6 text-center text-slate-500">ยังไม่มี conversion</td></tr>}
            {rows.map((c) => (
              <tr key={c.id} className="border-t border-slate-100 align-top">
                <td className={td}>{c.occurred_day}</td>
                <td className={td}>{name.get(c.program_id) ?? c.program_id}</td>
                <td className={`${td} font-mono text-xs`}>{c.conversion_ref}<span className="block text-slate-500">{c.kind}{c.package ? ` · ${c.package}` : ""}{c.stage ? ` · ${c.stage}` : ""} · {c.source}</span></td>
                <td className={td}>{c.display_name ?? "–"}</td>
                <td className={`${td} text-right tabular-nums`}>{baht(c.amount_satang)}</td>
                <td className={`${td} text-right tabular-nums`}>{baht(c.commission_satang)}</td>
                <td className={td}>{STATUS[c.status] ?? c.status}{c.reason && <span className="block text-xs text-slate-500">{c.reason}</span>}</td>
                <td className={td}>
                  {isAdmin && c.status !== "reversed" && (
                    <details className="min-w-40"><summary className="cursor-pointer text-xs underline">ยกเลิก</summary>
                      <ActionForm action={reverseConversionAction} submit="ยืนยันยกเลิก" className="mt-1 flex flex-col gap-1">
                        <input type="hidden" name="program" value={c.program_id} /><input type="hidden" name="ref" value={c.conversion_ref} />
                        <input name="reason" required minLength={3} maxLength={200} placeholder="เหตุผล" className={input} />
                      </ActionForm>
                    </details>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
