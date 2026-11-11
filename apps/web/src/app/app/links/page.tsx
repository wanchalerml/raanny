import { redirect } from "next/navigation";
import { getMyPartner, listMyCodes, listMyLinks, myPrograms, PLATFORMS, CODE_CHANGE_DAYS } from "@raanny/db";
import { ActionForm } from "@/components/action-form";
import { QrTools } from "@/components/qr-tools";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";
import { qrSvg } from "@/lib/qr";
import { partnerUrl, shareText, shareUrls } from "@/lib/share";
import { archiveLinkAction, createLinkAction, setCodeAction } from "../actions";

const PLATFORM_TH: Record<string, string> = {
  tiktok: "TikTok", youtube: "YouTube", facebook: "Facebook", instagram: "Instagram", line: "LINE", other: "อื่น ๆ",
};

function svgDataUrl(svg: string) {
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

// FR-R11–R15: codes, one link per clip, QR, share cards, share buttons.
export default async function LinksPage() {
  const { actor } = await requireViewer("/app/links");
  const env = await getEnv();
  const partner = await getMyPartner(env.DB, actor);
  if (!partner) redirect("/app");
  const [codes, links, programs] = await Promise.all([listMyCodes(env.DB, actor), listMyLinks(env.DB, actor), myPrograms(env.DB, actor)]);
  // M1 (FR-R70): a link belongs to one program the partner has joined
  const joined = programs.filter((p) => p.enrollment === "approved" || p.enrollment === "pending");
  const programName = new Map(programs.map((p) => [p.id, p.name]));
  const code = codes.find((c) => c.is_primary)!.code;
  const mainUrl = partnerUrl(env.APP_URL, code);
  const rows = await Promise.all(
    [{ id: "", slug: null as string | null, platform: "other", label: "หน้าแนะนำหลัก" as string | null, clicks: null as number | null, unique_clicks: null as number | null },
      ...links].map(async (l) => {
      const url = partnerUrl(env.APP_URL, code, l.slug);
      return { ...l, url, svg: await qrSvg(url), share: shareUrls(url, shareText(partner.display_name)) };
    }),
  );
  const input = "rounded-md border border-slate-300 px-3 py-2";
  return (
    <section className="flex flex-col gap-10">
      <div>
        <h1 className="text-2xl font-bold">รหัสแนะนำ</h1>
        <p className="mt-2 text-slate-700">รหัสหลัก <span className="font-mono text-lg font-bold">{code}</span> · ลิงก์ {mainUrl}</p>
        {codes.length > 1 && <p className="mt-1 text-sm text-slate-500">รหัสเก่าที่ยังใช้ได้: {codes.filter((c) => !c.is_primary).map((c) => c.code).join(", ")}</p>}
        <ActionForm action={setCodeAction} submit="ตั้งรหัสใหม่" className="mt-4 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-sm">รหัสใหม่ (A–Z, 0–9, 4–16 ตัว)</span>
            <input name="code" required minLength={4} maxLength={16} pattern="[A-Za-z0-9]{4,16}" className={`${input} font-mono uppercase`} />
          </label>
        </ActionForm>
        <p className="mt-2 text-xs text-slate-500">เปลี่ยนรหัสหลักได้ {CODE_CHANGE_DAYS} วันครั้ง รหัสเก่ายังใช้ได้ตลอดและไม่ให้คนอื่น</p>
      </div>

      <div>
        <h2 className="text-xl font-bold">สร้างลิงก์ต่อคลิป</h2>
        <ActionForm action={createLinkAction} submit="สร้างลิงก์" className="mt-4 grid gap-3 sm:grid-cols-4">
          <label className="flex flex-col gap-1">
            <span className="text-sm">โปรแกรม</span>
            <select name="program" className={input} defaultValue="bisedd">
              {joined.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm">ชื่อลิงก์ (a–z 0–9 -)</span>
            <input name="slug" required maxLength={32} pattern="[a-zA-Z0-9](?:[a-zA-Z0-9\-]{0,30}[a-zA-Z0-9])?" placeholder="ep3" className={input} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm">แพลตฟอร์ม</span>
            <select name="platform" className={input} defaultValue="tiktok">
              {PLATFORMS.map((p) => <option key={p} value={p}>{PLATFORM_TH[p]}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm">คำอธิบาย (ไม่บังคับ)</span>
            <input name="label" maxLength={80} className={input} />
          </label>
        </ActionForm>
      </div>

      <div className="flex flex-col gap-6">
        {rows.map((l) => (
          <article key={l.id || "main"} className="flex flex-col gap-4 rounded-lg border border-slate-200 p-4 sm:flex-row">
            {/* eslint-disable-next-line @next/next/no-img-element -- our own QR as a data: URL (no user HTML, FR-R51) */}
            <img src={svgDataUrl(l.svg)} alt={`QR ของ ${l.url}`} width={128} height={128} className="h-32 w-32 shrink-0" />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <p className="font-semibold">{l.label ?? l.slug} {l.slug && <span className="text-sm font-normal text-slate-500">· {PLATFORM_TH[l.platform]}</span>}
                {"program_id" in l && l.program_id && l.program_id !== "bisedd" && <span className="ml-2 rounded-full border border-white/10 px-2 py-0.5 text-xs font-normal text-slate-600">{programName.get(l.program_id) ?? l.program_id}</span>}</p>
              <p className="break-all font-mono text-sm">{l.url}</p>
              {l.clicks !== null && <p className="text-sm text-slate-600">คลิก {l.clicks} · ผู้ชมไม่ซ้ำ {l.unique_clicks}</p>}
              <QrTools svg={l.svg} url={l.url} code={code} displayName={partner.display_name} fileBase={`raanny-${code}${l.slug ? `-${l.slug}` : ""}`} />
              <p className="flex gap-3 text-sm">
                <a href={l.share.line} target="_blank" rel="noopener noreferrer" className="underline">แชร์ LINE</a>
                <a href={l.share.facebook} target="_blank" rel="noopener noreferrer" className="underline">แชร์ Facebook</a>
                <a href={l.share.x} target="_blank" rel="noopener noreferrer" className="underline pointer-coarse:px-1">แชร์ X</a>
              </p>
              {l.id && (
                <form action={archiveLinkAction}>
                  <input type="hidden" name="linkId" value={l.id} />
                  <button className="text-sm text-slate-500 underline">เก็บเข้าคลัง (สถิติยังอยู่ ลิงก์ยังใช้ได้)</button>
                </form>
              )}
            </div>
          </article>
        ))}
      </div>
      <p className="text-sm text-slate-600">ทุกคลิปและโพสต์ต้องบอกว่าได้ค่าตอบแทน เช่น &quot;คลิปนี้ได้ค่าคอมจาก Bisedd เมื่อมีคนซื้อผ่านลิงก์&quot; · ไม่มีการรับประกันรายได้ · เพิ่มโปรแกรมอื่นได้ที่หน้า <a href="/app/programs" className="underline">โปรแกรม</a></p>
    </section>
  );
}
