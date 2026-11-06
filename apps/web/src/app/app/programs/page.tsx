import { redirect } from "next/navigation";
import { getMyPartner, myPrograms } from "@raanny/db";
import { ActionForm } from "@/components/action-form";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";
import { BRAND } from "@/lib/brand";
import { bindText, ruleText } from "@/lib/program-text";
import { TERMS_MULTI, TERMS_MULTI_VERSION } from "@/lib/terms";
import { enrollAction } from "../actions";

const STATUS: Record<string, { text: string; cls: string }> = {
  approved: { text: "เข้าร่วมแล้ว", cls: "bg-green-50 text-green-800" },
  pending: { text: "รอยืนยันตัวตน", cls: "bg-amber-50 text-amber-800" },
  rejected: { text: "ไม่ผ่าน", cls: "bg-red-50 text-red-700" },
  suspended: { text: "ถูกระงับ", cls: "bg-red-50 text-red-700" },
};

// M1 (FR-R70): the programs a partner can promote. Internal programs approve a verified partner by themselves.
export default async function ProgramsPage() {
  const { actor } = await requireViewer("/app/programs");
  const { DB } = await getEnv();
  if (!(await getMyPartner(DB, actor))) redirect("/app");
  const programs = await myPrograms(DB, actor);
  return (
    <section className="flex flex-col gap-6">
      <div>
        <span className="eyebrow"><span className="eyebrow-dot" />Programs</span>
        <h1 className="mt-3 text-3xl font-bold">โปรแกรมที่แนะนำได้</h1>
        <p className="mt-2 text-sm text-slate-600">สมัคร Raanny ครั้งเดียว เลือกโปรแกรมที่อยากแนะนำ แต่ละโปรแกรมมีลิงก์และกติกาของตัวเอง ค่าแนะนำทุกโปรแกรมรวมโอนเป็นยอดเดียว · {BRAND.noIncomeGuarantee}</p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {programs.map((p) => {
          const s = p.enrollment ? STATUS[p.enrollment] : null;
          return (
            <article key={p.id} className="glass flex flex-col gap-3 p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold">{p.name}</h2>
                  <p className="text-xs text-slate-500">{p.seller_name}</p>
                </div>
                {s && <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs ${s.cls}`}>{s.text}</span>}
              </div>
              {p.tagline && <p className="text-sm text-slate-700">{p.tagline}</p>}
              <p className="text-sm"><span className="text-slate-500">ค่าแนะนำ:</span> {ruleText(p)}</p>
              <p className="text-xs text-slate-500">{bindText(p)}</p>
              {!p.enrollment && (
                <ActionForm action={enrollAction} submit="เข้าร่วมโปรแกรม" className="mt-auto flex flex-col gap-2">
                  <input type="hidden" name="program" value={p.id} />
                  <label className="flex items-start gap-2 text-xs text-slate-700"><input type="checkbox" name="accept" className="mt-0.5" /> ฉันยอมรับกติกาของโปรแกรมนี้และข้อกำหนดหลายโปรแกรม ({TERMS_MULTI_VERSION}) ด้านล่าง</label>
                </ActionForm>
              )}
            </article>
          );
        })}
      </div>
      <details className="glass p-5">
        <summary className="cursor-pointer text-sm font-semibold">ข้อกำหนดหลายโปรแกรม (ฉบับร่าง {TERMS_MULTI_VERSION} ยังไม่ผ่านนักกฎหมาย)</summary>
        <ul className="mt-3 flex flex-col gap-2 text-sm text-slate-700">
          {TERMS_MULTI.map((t) => <li key={t.title}><b className="text-slate-900">{t.title}:</b> {t.text}</li>)}
        </ul>
      </details>
    </section>
  );
}
