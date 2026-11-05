import Link from "next/link";
import { redirect } from "next/navigation";
import { hasRole, reviewQueue } from "@raanny/db";
import { ActionForm } from "@/components/action-form";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";
import { reviewAction } from "../actions";

const bkk = (ms: number) => new Date(ms + 7 * 3_600_000).toISOString().slice(0, 16).replace("T", " ");

// FR-R05–R07, R09: the reviewer queue. Documents open through raanny-api (audited); numbers stay masked here.
export default async function ReviewPage() {
  const { actor } = await requireViewer("/admin/review");
  if (actor.kind !== "staff" || !hasRole(actor, "reviewer")) redirect("/admin");
  const { DB } = await getEnv();
  const items = await reviewQueue(DB, actor);
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <p className="text-sm"><Link href="/admin" className="underline">← เจ้าหน้าที่</Link></p>
      <h1 className="mt-2 text-2xl font-bold">คิวตรวจยืนยันตัวตน / บัญชีธนาคาร</h1>
      <p className="mt-1 text-sm text-slate-600">เทียบชื่อและเลขกับเอกสาร · ชื่อบัญชีต้องตรงกับชื่อที่ยืนยันแล้ว (ไม่ต้องมีรูปหน้าสมุด — Kelvin 5 พ.ย.) · หนังสือรับรองไม่เกิน 6 เดือน · ทุกการเปิดเอกสารถูกบันทึก</p>
      {items.length === 0 && <p className="mt-6 rounded-lg bg-slate-50 p-4 text-slate-600">ไม่มีรายการรอตรวจ</p>}
      <div className="mt-6 flex flex-col gap-4">
        {items.map((i) => (
          <article key={`${i.kind}-${i.id}`} className="rounded-lg border border-slate-200 p-4">
            <p className="font-semibold">{i.kind === "kyc" ? "ยืนยันตัวตน" : "บัญชีธนาคาร"} · {i.display_name} <span className="text-sm font-normal text-slate-500">({i.partner_type === "juristic" ? "นิติบุคคล" : "บุคคลธรรมดา"}) · ส่ง {bkk(i.submitted_at)}</span></p>
            <p className="mt-1 text-sm">ชื่อ: <span className="font-medium">{i.legal_name}</span></p>
            <p className="text-sm text-slate-700">{i.detail}</p>
            <p className="mt-2 flex gap-4 text-sm">
              {i.file_ids.map((f, n) => <a key={f} href={`/api/v1/files/${f}`} target="_blank" rel="noopener noreferrer" className="underline">เปิดเอกสาร {n + 1}</a>)}
            </p>
            <div className="mt-3 flex flex-wrap items-start gap-6">
              <ActionForm action={reviewAction} submit="อนุมัติ" className="flex flex-col gap-2">
                <input type="hidden" name="kind" value={i.kind} /><input type="hidden" name="id" value={i.id} /><input type="hidden" name="decision" value="approve" />
              </ActionForm>
              <ActionForm action={reviewAction} submit="ตีกลับ" className="flex flex-col gap-2">
                <input type="hidden" name="kind" value={i.kind} /><input type="hidden" name="id" value={i.id} /><input type="hidden" name="decision" value="reject" />
                <input name="reason" required minLength={3} maxLength={300} placeholder="เหตุผลที่พาร์ทเนอร์จะเห็น" className="rounded-md border border-slate-300 px-3 py-2 text-sm" />
              </ActionForm>
            </div>
          </article>
        ))}
      </div>
    </main>
  );
}
