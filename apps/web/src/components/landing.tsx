import { notFound } from "next/navigation";
import { resolveCode, resolveLink } from "@raanny/db";
import { getEnv } from "@/lib/server/env";
import { recordLandingView } from "@/lib/server/landing-view";
import { biseddSignupUrl } from "@/lib/bisedd-link";
import { BRAND } from "@/lib/brand";

// FR-R16–R18: "แนะนำโดย <ชื่อ>", disclosure, one button to Bisedd with the code (IC-01). Records the view.
export async function Landing({ code, slug }: { code: string; slug: string | null }) {
  const env = await getEnv();
  const partner = await resolveCode(env.DB, code);
  if (!partner || !partner.active) notFound();
  const link = slug ? await resolveLink(env.DB, partner.partnerId, slug) : null;
  if (slug && !link) notFound();
  const clickId = await recordLandingView(env.DB, env, { partnerId: partner.partnerId, linkId: link?.id ?? null, code: partner.primaryCode });
  const href = biseddSignupUrl({ code: partner.primaryCode, clickId, platform: link?.platform ?? null, slug });
  const initial = partner.displayName.trim().slice(0, 1).toUpperCase() || "R";
  return (
    <main className="mx-auto max-w-xl px-4 py-12">
      <div className="rise flex items-center gap-3">
        <span className="grid h-11 w-11 place-items-center rounded-full bg-gradient-to-br from-brand-600 via-pink-500 to-violet-500 text-lg font-bold text-white shadow-lg shadow-pink-500/30" aria-hidden>{initial}</span>
        <div>
          <p className="text-xs text-slate-500">แนะนำโดย</p>
          <p className="text-sm font-semibold text-slate-900">{partner.displayName}</p>
        </div>
      </div>
      <h1 className="rise rise-2 mt-8 text-4xl font-extrabold leading-[1.15] tracking-tight">
        ให้ <span className="text-gradient">Bisedd</span> ทำใบเสร็จ ใบกำกับภาษี และบัญชีให้อัตโนมัติ
      </h1>
      <ul className="rise rise-3 mt-8 grid gap-3">
        {[
          "เงินเข้าผ่าน Stripe หรือพร้อมเพย์ ระบบออกใบเสร็จ/ใบกำกับภาษีให้เอง",
          "รายงานภาษีขาย ภาษีซื้อ และหัก ณ ที่จ่าย เตรียมให้ทุกเดือน",
          "ใช้ฟรี 30 Token ต่อเดือน (1 Token = 1 เอกสาร)",
        ].map((text, i) => (
          <li key={text} className="glass flex items-start gap-3 p-4 text-slate-700">
            <span className="text-gradient w-7 shrink-0 pt-0.5 font-mono text-sm font-bold" aria-hidden>{String(i + 1).padStart(2, "0")}</span>
            <span className="pt-1 text-sm">{text}</span>
          </li>
        ))}
      </ul>
      <a href={href} rel="noopener" className="mt-8 block rounded-2xl bg-brand-600 px-6 py-4 text-center text-lg font-bold text-white">
        ลองใช้ Bisedd ฟรี →
      </a>
      <p className="mt-3 text-center text-sm text-slate-600">รหัสผู้แนะนำ <span className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 font-mono font-semibold text-slate-900">{partner.primaryCode}</span> ใส่ให้อัตโนมัติ</p>
      <p className="mt-10 rounded-xl border border-white/5 bg-slate-50 p-4 text-xs leading-relaxed text-slate-600">
        {partner.displayName} ได้รับค่าตอบแทนจาก Bisedd เมื่อมีการซื้อผ่านลิงก์นี้ · ราคาของคุณเท่าเดิม · {BRAND.providedBy}
      </p>
    </main>
  );
}
