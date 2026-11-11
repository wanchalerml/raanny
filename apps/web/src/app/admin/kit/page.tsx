import Link from "next/link";
import { redirect } from "next/navigation";
import { AUDIENCES, hasRole, LENGTHS, listKit, listScripts, scriptProblems } from "@raanny/db";
import { ActionForm } from "@/components/action-form";
import { KitUpload } from "@/components/kit-upload";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";
import { AUDIENCE_TH, KIND_TH, LENGTH_TH } from "@/lib/kit-labels";
import { kitStatusAction, scriptSaveAction, scriptStatusAction } from "../actions";

// FR-R43: files and scripts start as drafts; an admin publishes them (scripts are checked against FR-R46 first).
export default async function AdminKitPage() {
  const { actor } = await requireViewer("/admin/kit");
  if (actor.kind !== "staff" || !hasRole(actor, "admin")) redirect("/admin");
  const { DB } = await getEnv();
  const [files, scripts] = await Promise.all([listKit(DB, actor), listScripts(DB, actor)]);
  const input = "rounded-md border border-slate-300 px-2 py-1 text-sm";
  const scriptForm = (s?: (typeof scripts)[number]) => (
    <ActionForm action={scriptSaveAction} submit={s ? "บันทึก (กลับเป็นฉบับร่าง)" : "เพิ่มสคริปต์"} className="flex flex-col gap-2">
      {s && <input type="hidden" name="id" value={s.id} />}
      <div className="flex flex-wrap gap-2">
        <select name="audience" defaultValue={s?.audience ?? "online_shop"} className={input}>{AUDIENCES.map((a) => <option key={a} value={a}>{AUDIENCE_TH[a]}</option>)}</select>
        <select name="length" defaultValue={s?.length ?? "60s"} className={input}>{LENGTHS.map((l) => <option key={l} value={l}>{LENGTH_TH[l]}</option>)}</select>
        <input name="title" required defaultValue={s?.title} placeholder="ชื่อ" maxLength={120} className={`${input} min-w-48 flex-1`} />
      </div>
      <textarea name="body" required rows={6} defaultValue={s?.body} maxLength={6000} className={input} />
    </ActionForm>
  );
  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <p className="text-sm"><Link href="/admin" className="underline">← เจ้าหน้าที่</Link></p>
      <h1 className="mt-2 text-2xl font-bold">สื่อและสคริปต์</h1>
      <section className="mt-6 flex flex-col gap-3">
        <h2 className="text-xl font-bold">ไฟล์</h2>
        <KitUpload />
        <ul className="divide-y divide-slate-100 text-sm">
          {files.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>{f.title} <span className="text-slate-500">· {KIND_TH[f.kind]} · {f.status === "published" ? "เผยแพร่แล้ว" : "ฉบับร่าง"}</span> <a href={`/api/v1/kit/${f.id}`} className="underline">เปิด</a></span>
              <ActionForm action={kitStatusAction} submit={f.status === "published" ? "เก็บเข้าคลัง" : "เผยแพร่"} className="flex">
                <input type="hidden" name="id" value={f.id} /><input type="hidden" name="status" value={f.status === "published" ? "archived" : "published"} />
              </ActionForm>
            </li>
          ))}
        </ul>
      </section>
      <section className="mt-8 flex flex-col gap-4">
        <h2 className="text-xl font-bold">สคริปต์</h2>
        <p className="text-sm text-slate-600">เผยแพร่ได้เมื่อ: บอกว่าได้ค่าตอบแทน · ไม่สัญญารายได้ · ไม่อ้างฟีเจอร์ที่ไม่มี · ไม่ชวนสมัครพาร์ทเนอร์เพื่อรับผลตอบแทน</p>
        {scripts.map((s) => {
          const problems = scriptProblems(s.body);
          return (
            <article key={s.id} className="rounded-lg border border-slate-200 p-4">
              <p className="font-semibold">{s.title} <span className="text-sm font-normal text-slate-500">· {AUDIENCE_TH[s.audience]} · {LENGTH_TH[s.length]} · {s.status === "published" ? "เผยแพร่แล้ว" : "ฉบับร่าง"}</span></p>
              {problems.length > 0 && <p className="text-sm text-red-700">ยังเผยแพร่ไม่ได้: {problems.join(" · ")}</p>}
              <details className="mt-2"><summary className="cursor-pointer text-sm underline">แก้ไข</summary><div className="mt-2">{scriptForm(s)}</div></details>
              <ActionForm action={scriptStatusAction} submit={s.status === "published" ? "เก็บเข้าคลัง" : "เผยแพร่"} className="mt-2 flex">
                <input type="hidden" name="id" value={s.id} /><input type="hidden" name="status" value={s.status === "published" ? "archived" : "published"} />
              </ActionForm>
            </article>
          );
        })}
        <details><summary className="cursor-pointer text-sm underline">เพิ่มสคริปต์ใหม่</summary><div className="mt-2">{scriptForm()}</div></details>
      </section>
    </main>
  );
}
