import { redirect } from "next/navigation";
import { getMyPartner, SOCIAL_KEYS } from "@raanny/db";
import { ActionForm } from "@/components/action-form";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";
import { profileAction, signOutEverywhereAction } from "../actions";

const LABEL: Record<string, string> = { tiktok: "TikTok", youtube: "YouTube", facebook: "Facebook", instagram: "Instagram", line: "LINE" };

// FR-R04: display name and social links; SPEC-D1 FR-R01c: sign out everywhere.
export default async function ProfilePage() {
  const { actor } = await requireViewer("/app/profile");
  const { DB } = await getEnv();
  const partner = await getMyPartner(DB, actor);
  if (!partner) redirect("/app");
  const socials = JSON.parse(partner.socials) as Record<string, string>;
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
      <form action={signOutEverywhereAction}>
        <button className="text-sm text-red-700 underline">ออกจากระบบทุกเครื่อง</button>
      </form>
    </section>
  );
}
