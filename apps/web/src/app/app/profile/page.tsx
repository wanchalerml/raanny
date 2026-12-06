import { redirect } from "next/navigation";
import { getMyPartner, getSetting, myMcpGrants, SOCIAL_KEYS } from "@raanny/db";
import { ActionForm } from "@/components/action-form";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";
import { profileAction, revokeMcpGrantAction, signOutEverywhereAction } from "../actions";

const LABEL: Record<string, string> = { tiktok: "TikTok", youtube: "YouTube", facebook: "Facebook", instagram: "Instagram", line: "LINE" };

// FR-R04: display name and social links; SPEC-D1 FR-R01c: sign out everywhere.
export default async function ProfilePage() {
  const { actor } = await requireViewer("/app/profile");
  const { DB } = await getEnv();
  const partner = await getMyPartner(DB, actor);
  if (!partner) redirect("/app");
  const socials = JSON.parse(partner.socials) as Record<string, string>;
  const [grants, mcpOn] = await Promise.all([myMcpGrants(DB, actor), getSetting<boolean>(DB, actor, "mcp_enabled")]);
  const when = (ms: number | null) => (ms ? new Date(ms + 7 * 3_600_000).toISOString().slice(0, 16).replace("T", " ") : "–");
  const input = "rounded-md border border-slate-300 px-3 py-2";
  return (
    <section className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-bold">โปรไฟล์</h1>
        <p className="mt-1 text-sm text-slate-600">ประเภท: {partner.type === "individual" ? "บุคคลธรรมดา" : "นิติบุคคล"} · สถานะ: {partner.status === "verified" ? "ยืนยันตัวตนแล้ว" : "ยังไม่ยืนยันตัวตน (ต้องยืนยันก่อนรับเงินครั้งแรก)"}</p>
        <ActionForm action={profileAction} submit="บันทึก" className="mt-4 flex flex-col gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-sm">ชื่อที่แสดง</span>
            <input name="displayName" required maxLength={40} defaultValue={partner.display_name} className={input} />
          </label>
          {SOCIAL_KEYS.map((k) => (
            <label key={k} className="flex flex-col gap-1">
              <span className="text-sm">{LABEL[k]} (https://…)</span>
              <input name={k} type="url" defaultValue={socials[k] ?? ""} className={input} />
            </label>
          ))}
        </ActionForm>
      </div>
      <div id="ai">
        <h2 className="text-xl font-bold">การเชื่อมต่อ AI (Claude)</h2>
        <p className="mt-1 text-sm text-slate-600">
          ให้ Claude อ่านลิงก์ สถิติ ค่าคอม และโปรแกรมของคุณแบบอ่านอย่างเดียว · โอน/ถอนเงิน แก้บัญชีรับเงิน และการตั้งค่า ทำในแอปนี้เท่านั้น
          {" · "}<a href="/privacy#ai-mcp" className="underline">ความเป็นส่วนตัว</a>
          {mcpOn !== true && <span className="mt-1 block text-amber-800">ยังไม่เปิดให้ใช้ (ทีมงานกำลังทดสอบ)</span>}
        </p>
        <ol className="mt-3 list-decimal pl-5 text-sm text-slate-700">
          <li>เปิด claude.ai › Settings › Connectors › Add custom connector</li>
          <li>ชื่อ Raanny · URL <span className="break-all font-mono">https://raanny.bisedd.com/mcp</span> (เว้นช่อง OAuth Client ID/Secret ว่าง)</li>
          <li>กด Connect → หน้านี้จะถามให้อนุญาต → กด อนุญาต</li>
        </ol>
        {grants.length === 0 ? <p className="mt-3 text-sm text-slate-500">ยังไม่มีการเชื่อมต่อ</p> : (
          <ul className="mt-3 flex flex-col gap-2">
            {grants.map((g) => (
              <li key={g.id} className="glass flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
                <span><span className="font-semibold">{g.client_name}</span> · อนุญาตเมื่อ {when(g.created_at)} · ใช้ล่าสุด {when(g.last_used_at)}</span>
                <form action={revokeMcpGrantAction}>
                  <input type="hidden" name="grantId" value={g.id} />
                  <button className="rounded-lg border border-red-200 px-3 py-1.5 text-sm text-red-700">ยกเลิกการเชื่อมต่อ</button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </div>
      <form action={signOutEverywhereAction}>
        <button className="text-sm text-red-700 underline">ออกจากระบบทุกเครื่อง</button>
      </form>
    </section>
  );
}
