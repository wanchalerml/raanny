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
  return (
    <main className="mx-auto max-w-xl px-4 py-14">
      <p className="text-sm font-semibold text-brand-700">แนะนำโดย {partner.displayName}</p>
      <h1 className="mt-2 text-3xl font-bold">ให้ Bisedd ทำใบเสร็จ ใบกำกับภาษี และบัญชีให้อัตโนมัติ</h1>
      <ul className="mt-6 list-disc space-y-1 pl-5 text-slate-700">
        <li>เงินเข้าผ่าน Stripe หรือพร้อมเพย์ ระบบออกใบเสร็จ/ใบกำกับภาษีให้เอง</li>
        <li>รายงานภาษีขาย ภาษีซื้อ และหัก ณ ที่จ่าย เตรียมให้ทุกเดือน</li>
        <li>ใช้ฟรี 30 Token ต่อเดือน (1 Token = 1 เอกสาร)</li>
      </ul>
      <a href={href} rel="noopener" className="mt-8 inline-block rounded-lg bg-brand-600 px-6 py-3 text-lg font-semibold text-white hover:bg-brand-700">
        ลองใช้ Bisedd ฟรี
      </a>
      <p className="mt-3 text-sm text-slate-600">รหัสผู้แนะนำ <span className="font-mono font-semibold">{partner.primaryCode}</span> ใส่ให้อัตโนมัติ</p>
      <p className="mt-10 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
        {partner.displayName} ได้รับค่าตอบแทนจาก Bisedd เมื่อมีการซื้อผ่านลิงก์นี้ · ราคาของคุณเท่าเดิม · {BRAND.providedBy}
      </p>
    </main>
  );
}
