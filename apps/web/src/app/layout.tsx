import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import { BRAND } from "@/lib/brand";
import "./globals.css";

export const metadata: Metadata = {
  title: `${BRAND.name} (${BRAND.nameTh}) — ${BRAND.providedBy}`,
  description: "โปรแกรมพาร์ทเนอร์แนะนำ Bisedd ระบบใบเสร็จ ใบกำกับภาษี และบัญชีอัตโนมัติ",
};

export const viewport: Viewport = { themeColor: "#07070d", colorScheme: "dark" };

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Render per request so Next.js can stamp the CSP nonce from src/proxy.ts on its scripts (FR-R50).
  await connection();
  return (
    <html lang="th" className="h-full antialiased">
      <body className="min-h-full flex flex-col text-slate-900">
        <div className="flex-1">{children}</div>
        <footer className="mt-16 border-t border-white/5 px-4 py-8 text-center text-xs text-slate-500">
          <p><span className="font-semibold text-slate-700">{BRAND.name}</span> ({BRAND.nameTh}) · {BRAND.providedBy}</p>
        </footer>
      </body>
    </html>
  );
}
