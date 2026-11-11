import Link from "next/link";
import { redirect } from "next/navigation";
import { hasRole, listPartners, VIOLATION_RULES } from "@raanny/db";
import { ActionForm } from "@/components/action-form";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";
import { RULE_TH } from "@/lib/kit-labels";
import { baht } from "@/lib/stats";
import { partnerAction } from "../actions";

const STATUS: Record<string, string> = { active: "ใช้งาน", verified: "ยืนยันแล้ว", suspended: "ถูกระงับ", closed: "ปิดบัญชี" };

// FR-R46/R47: every partner, with ask-to-fix (reviewer), suspend/restore and ledger adjustments (admin).
export default async function PartnersPage() {
  const { actor } = await requireViewer("/admin/partners");
  if (actor.kind !== "staff" || !hasRole(actor, "reviewer")) redirect("/admin");
  const { DB } = await getEnv();
  const partners = await listPartners(DB, actor);
  const isAdmin = hasRole(actor, "admin");
  const input = "rounded-md border border-slate-300 px-2 py-1 text-sm";
  const ruleSelect = (
    <select name="rule" className={input} defaultValue="no_disclosure">{VIOLATION_RULES.map((r) => <option key={r} value={r}>{RULE_TH[r]}</option>)}</select>
  );
  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <p className="text-sm"><Link href="/admin" className="underline">← เจ้าหน้าที่</Link></p>
      <h1 className="mt-2 text-2xl font-bold">พาร์ทเนอร์ ({partners.length})</h1>
      <p className="mt-1 text-sm text-slate-600">ระงับ = หยุดค่าคอมใหม่ รหัสใช้ไม่ได้ ยอดที่ยังไม่จ่ายถูกพัก · ทุกการกดบันทึกเหตุผลและลง audit</p>
      <div className="mt-6 flex flex-col gap-4">
        {partners.map((p) => (
          <article key={p.id} className={`rounded-lg border p-4 ${p.status === "suspended" ? "border-red-200 bg-red-50" : "border-slate-200"}`}>
            <p className="font-semibold">{p.display_name} <span className="font-mono text-sm">{p.primary_code}</span> <span className="text-sm font-normal text-slate-600">· {STATUS[p.status] ?? p.status} · {p.type === "juristic" ? "นิติบุคคล" : "บุคคล"}</span></p>
            <p className="text-sm text-slate-700">ลูกค้า {p.customers} · ยอดซื้อ 30 วัน {baht(p.sales_30d_satang)} · ค่าคอมคงเหลือ {baht(p.balance_satang)} · บันทึกกติกา {p.violations}</p>
            {p.suspended_reason && <p className="text-sm text-red-700">เหตุที่ระงับ: {p.suspended_reason}</p>}
            <details className="mt-2">
              <summary className="cursor-pointer text-sm underline">จัดการ</summary>
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                <ActionForm action={partnerAction} submit="ขอให้แก้" className="flex flex-col gap-2">
                  <input type="hidden" name="partner" value={p.id} /><input type="hidden" name="op" value="fix" />
                  {ruleSelect}
                  <input name="url" inputMode="url" placeholder="ลิงก์คลิป/โพสต์ (https://)" className={input} />
                  <input name="note" required minLength={3} placeholder="สิ่งที่ต้องแก้" className={input} />
                </ActionForm>
                {isAdmin && p.status !== "suspended" && (
                  <ActionForm action={partnerAction} submit="ระงับบัญชี" className="flex flex-col gap-2">
                    <input type="hidden" name="partner" value={p.id} /><input type="hidden" name="op" value="suspend" />
                    {ruleSelect}
                    <input name="url" inputMode="url" placeholder="ลิงก์หลักฐาน (https://)" className={input} />
                    <input name="note" required minLength={3} placeholder="เหตุผล" className={input} />
                  </ActionForm>
                )}
                {isAdmin && p.status === "suspended" && (
                  <ActionForm action={partnerAction} submit="คืนสถานะ" className="flex flex-col gap-2">
                    <input type="hidden" name="partner" value={p.id} /><input type="hidden" name="op" value="restore" />
                    <input name="note" required minLength={3} placeholder="เหตุผล" className={input} />
                  </ActionForm>
                )}
                {isAdmin && (
                  <ActionForm action={partnerAction} submit="ปรับยอดค่าคอม" className="flex flex-col gap-2">
                    <input type="hidden" name="partner" value={p.id} /><input type="hidden" name="op" value="adjust" />
                    <input name="amount" required type="number" step="0.01" placeholder="บาท (ติดลบ = หัก)" className={input} />
                    <input name="note" required minLength={3} placeholder="เหตุผล" className={input} />
                  </ActionForm>
                )}
              </div>
            </details>
          </article>
        ))}
      </div>
    </main>
  );
}
