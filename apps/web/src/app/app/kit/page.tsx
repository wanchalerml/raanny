import Link from "next/link";
import { redirect } from "next/navigation";
import { AUDIENCES, getMyPartner, LENGTHS, listKit, listScripts } from "@raanny/db";
import { CopyButton } from "@/components/copy-button";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";
import { AUDIENCE_TH, KIND_TH, LENGTH_TH } from "@/lib/kit-labels";

// FR-R43: files and reviewed scripts that admins published. Partners copy scripts; nothing here promises income.
export default async function KitPage({ searchParams }: PageProps<"/app/kit">) {
  const { actor } = await requireViewer("/app/kit");
  const { DB } = await getEnv();
  if (!(await getMyPartner(DB, actor))) redirect("/app");
  const sp = await searchParams;
  const audience = typeof sp.audience === "string" && (AUDIENCES as readonly string[]).includes(sp.audience) ? sp.audience : undefined;
  const length = typeof sp.length === "string" && (LENGTHS as readonly string[]).includes(sp.length) ? sp.length : undefined;
  const [files, scripts] = await Promise.all([listKit(DB, actor), listScripts(DB, actor, { audience, length })]);
  const q = (a?: string, l?: string) => `/app/kit?${new URLSearchParams({ ...(a ? { audience: a } : {}), ...(l ? { length: l } : {}) })}`;
  const chip = (on: boolean) => `inline-flex items-center rounded-full border px-3 py-1 text-sm pointer-coarse:min-h-11 ${on ? "border-brand-600 bg-brand-50 font-semibold" : "border-slate-300"}`;
  return (
    <section className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-bold">สื่อและสคริปต์</h1>
        <p className="mt-1 text-sm text-slate-600">ใช้ได้เฉพาะทำคอนเทนต์แนะนำ Bisedd · ทุกคลิปต้องบอกว่าได้ค่าตอบแทน · อ่าน <Link href="/app/guide" className="underline">แนวทางและกติกา</Link> ก่อนโพสต์</p>
      </div>
      <div>
        <h2 className="text-xl font-bold">สคริปต์ที่ตรวจแล้ว</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link href={q(undefined, length)} className={chip(!audience)}>ทุกกลุ่ม</Link>
          {AUDIENCES.map((a) => <Link key={a} href={q(a, length)} className={chip(audience === a)}>{AUDIENCE_TH[a]}</Link>)}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <Link href={q(audience, undefined)} className={chip(!length)}>ทุกความยาว</Link>
          {LENGTHS.map((l) => <Link key={l} href={q(audience, l)} className={chip(length === l)}>{LENGTH_TH[l]}</Link>)}
        </div>
        {scripts.length === 0 && <p className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">ยังไม่มีสคริปต์ในหมวดนี้</p>}
        <div className="mt-4 flex flex-col gap-4">
          {scripts.map((s) => (
            <article key={s.id} className="rounded-lg border border-slate-200 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold">{s.title} <span className="text-sm font-normal text-slate-500">· {AUDIENCE_TH[s.audience]} · {LENGTH_TH[s.length]}</span></p>
                <CopyButton text={s.body} />
              </div>
              <p className="mt-2 whitespace-pre-line text-sm text-slate-800">{s.body}</p>
            </article>
          ))}
        </div>
      </div>
      <div>
        <h2 className="text-xl font-bold">ไฟล์</h2>
        {files.length === 0 ? <p className="mt-2 text-sm text-slate-500">ยังไม่มีไฟล์</p> : (
          <ul className="mt-2 divide-y divide-slate-100 text-sm">
            {files.map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-3 py-2">
                <span>{f.title} <span className="text-slate-500">· {KIND_TH[f.kind] ?? f.kind} · {(f.size_bytes / 1024 / 1024).toFixed(1)} MB</span></span>
                <a href={`/api/v1/kit/${f.id}`} className="underline">ดาวน์โหลด</a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
