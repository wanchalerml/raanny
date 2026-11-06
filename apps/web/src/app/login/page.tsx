import { redirect } from "next/navigation";
import { getViewer } from "@/lib/server/session";
import { BRAND } from "@/lib/brand";

const ERRORS: Record<string, string> = {
  cancelled: "ยกเลิกการเข้าสู่ระบบ",
  expired: "หน้าเข้าสู่ระบบหมดอายุ ลองใหม่อีกครั้ง",
  provider: "เข้าสู่ระบบไม่สำเร็จ ลองใหม่อีกครั้ง",
};

// SPEC-D1 FR-R01a: Google only (Kelvin 5 Nov 2569: "ใช้ login ด้วย google เท่านั้น"; LINE removed, email waits for Q-D1).
export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const next = typeof sp.next === "string" && sp.next.startsWith("/") && !sp.next.startsWith("//") ? sp.next : "/app";
  if (await getViewer()) redirect(next);
  const error = typeof sp.error === "string" ? ERRORS[sp.error] : undefined;
  const q = `?next=${encodeURIComponent(next)}`;
  return (
    <main className="mx-auto max-w-md px-4 py-20">
      <div className="glow-card rise p-8">
        <span className="logo-mark" aria-hidden>R</span>
        <h1 className="mt-5 text-3xl font-bold">เข้าสู่ระบบ <span className="text-gradient">{BRAND.name}</span></h1>
        <p className="mt-2 text-slate-600">Partner Studio สำหรับครีเอเตอร์และนักการตลาดที่แนะนำ Bisedd</p>
        {error && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <a href={`/auth/google/start${q}`} className="mt-8 flex items-center justify-center gap-3 rounded-xl bg-white px-4 py-3 font-semibold text-[#1f1f2b] shadow-lg shadow-black/30 transition hover:brightness-95">
          <svg viewBox="0 0 48 48" className="h-5 w-5" aria-hidden><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
          เข้าสู่ระบบด้วย Google
        </a>
      </div>
      <p className="mt-10 text-center text-xs text-slate-500">
        <a href="/auth/google/start?staff=1" className="underline">เจ้าหน้าที่ Bisedd</a>
      </p>
    </main>
  );
}
