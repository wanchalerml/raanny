import type { Metadata } from "next";
import Link from "next/link";
import { BRAND } from "@/lib/brand";
import { PRIVACY_MCP_ANCHOR, PRIVACY_MCP_EN, PRIVACY_MCP_TH } from "@/lib/privacy-mcp";

export const metadata: Metadata = { title: `ความเป็นส่วนตัว · ${BRAND.name}` };

// #mcp-privacy-raanny: only the section Kelvin approved (MCP-5). Nothing else is added here without KOOL/Kelvin.
export default function PrivacyPage() {
  const section = (t: typeof PRIVACY_MCP_TH | typeof PRIVACY_MCP_EN, lang: "th" | "en") => (
    <div lang={lang} className="glass p-5">
      <h3 className="font-semibold text-slate-900">{t.title}</h3>
      <p className="mt-2 leading-relaxed text-slate-700">
        {t.body}<Link href="/app/profile#ai" className="underline">{t.revokeLabel}</Link>{t.tail}
      </p>
    </div>
  );
  return (
    <main className="mx-auto max-w-3xl px-4 py-12">
      <p className="text-sm"><Link href="/" className="underline">{BRAND.name}</Link></p>
      <h1 className="mt-2 text-2xl font-bold">ความเป็นส่วนตัว · Privacy</h1>
      <section id={PRIVACY_MCP_ANCHOR} className="mt-6 flex scroll-mt-6 flex-col gap-4">
        <h2 className="text-xl font-bold">การเชื่อมต่อ AI · AI connections</h2>
        {section(PRIVACY_MCP_TH, "th")}
        {section(PRIVACY_MCP_EN, "en")}
      </section>
    </main>
  );
}
