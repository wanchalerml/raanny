import Link from "next/link";
import { redirect } from "next/navigation";
import { hasRole, listPrograms } from "@raanny/db";
import { ActionForm } from "@/components/action-form";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";
import { bindText, ruleText } from "@/lib/program-text";
import { programRuleAction, programStatusAction } from "../actions";

// (the FR-R52 source guard forbids the cookie prefix in web code, so the Bisedd source is the fallback label)
const sourceText = (k: string) => (k === "manual" ? "ยืนยันด้วยมือ" : k === "webhook" ? "webhook ของโปรแกรม" : "event จาก Bisedd");

// M1 (FR-R70/R71): programs. Bisedd (program 1) is always active; the others start as drafts from migration 0010.
export default async function AdminProgramsPage() {
  const { actor } = await requireViewer("/admin/programs");
  if (actor.kind !== "staff" || !hasRole(actor, "admin")) redirect("/admin");
  const { DB } = await getEnv();
  const programs = await listPrograms(DB, actor);
  const input = "rounded-md border border-slate-300 px-2 py-1 text-sm";
  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <p className="text-sm"><Link href="/admin" className="underline">← เจ้าหน้าที่</Link></p>
      <h1 className="mt-2 text-2xl font-bold">โปรแกรม</h1>
      <p className="mt-1 text-sm text-slate-600">เปิดโปรแกรมเมื่อแหล่ง event พร้อม (M2/M3) · เปลี่ยนกติกามีผลกับ conversion ต่อจากนี้ (ต้องแจ้งพาร์ทเนอร์ล่วงหน้า 7 วันตามข้อกำหนด 2026-12-draft) · ทุกการเปลี่ยนลง audit_log</p>
      <div className="mt-6 flex flex-col gap-4">
        {programs.map((p) => (
          <article key={p.id} className="glass p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-semibold">{p.name} <span className="font-mono text-xs text-slate-500">{p.id}</span></p>
              <span className={`rounded-full px-2 py-0.5 text-xs ${p.status === "active" ? "bg-green-50 text-green-800" : p.status === "paused" ? "bg-red-50 text-red-700" : "bg-slate-100 text-slate-600"}`}>{p.status}</span>
            </div>
            <p className="mt-1 text-sm text-slate-700">{ruleText(p)}</p>
            <p className="text-xs text-slate-500">{bindText(p)} · พักจ่าย {p.hold_days ?? "ตามค่าตั้ง"} วัน · {sourceText(p.source_kind)}{p.webhook_secret_ref ? ` (secret ${p.webhook_secret_ref})` : ""} · ปลายทาง {p.landing_url}</p>
            {p.id !== "bisedd" && (
              <div className="mt-3 flex flex-wrap items-end gap-4">
                <ActionForm action={programStatusAction} submit="บันทึกสถานะ" className="flex items-end gap-2">
                  <input type="hidden" name="program" value={p.id} />
                  <select name="status" defaultValue={p.status} className={input}>
                    <option value="draft">draft</option><option value="active">active</option><option value="paused">paused</option>
                  </select>
                </ActionForm>
                <details className="flex-1">
                  <summary className="cursor-pointer text-xs underline">แก้กติกา (JSON)</summary>
                  <ActionForm action={programRuleAction} submit="บันทึกกติกา" className="mt-2 flex flex-col gap-2">
                    <input type="hidden" name="program" value={p.id} />
                    <textarea name="rule" rows={3} defaultValue={JSON.stringify(p.rule)} className={`${input} font-mono`} />
                  </ActionForm>
                </details>
              </div>
            )}
          </article>
        ))}
      </div>
    </main>
  );
}
