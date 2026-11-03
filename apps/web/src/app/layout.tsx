import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import { BRAND } from "@/lib/brand";
import "./globals.css";

export const metadata: Metadata = {
  title: `${BRAND.name} (${BRAND.nameTh}) — ${BRAND.providedBy}`,
  description: "โปรแกรมพาร์ทเนอร์แนะนำ Bisedd ระบบใบเสร็จ ใบกำกับภาษี และบัญชีอัตโนมัติ",
};

export const viewport: Viewport = { themeColor: "#ea580c" };

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Render per request so Next.js can stamp the CSP nonce from src/proxy.ts on its scripts (FR-R50).
  await connection();
  return (
    <html lang="th" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-white text-slate-900">
        <div className="flex-1">{children}</div>
        <footer className="border-t border-slate-200 px-4 py-6 text-center text-sm text-slate-600">
          <p>{BRAND.providedBy}</p>
        </footer>
      </body>
    </html>
  );
}
