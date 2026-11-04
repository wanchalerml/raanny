import { redirect } from "next/navigation";
import { getViewer } from "@/lib/server/session";
import { BRAND } from "@/lib/brand";

const ERRORS: Record<string, string> = {
  cancelled: "ยกเลิกการเข้าสู่ระบบ",
  expired: "หน้าเข้าสู่ระบบหมดอายุ ลองใหม่อีกครั้ง",
  provider: "เข้าสู่ระบบไม่สำเร็จ ลองใหม่อีกครั้ง",
};

// SPEC-D1 FR-R01a: Google and LINE only (email sign-in waits for Q-D1).
export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const next = typeof sp.next === "string" && sp.next.startsWith("/") && !sp.next.startsWith("//") ? sp.next : "/app";
  if (await getViewer()) redirect(next);
  const error = typeof sp.error === "string" ? ERRORS[sp.error] : undefined;
  const q = `?next=${encodeURIComponent(next)}`;
  return (
    <main className="mx-auto max-w-sm px-4 py-16">
      <h1 className="text-2xl font-bold">เข้าสู่ระบบ {BRAND.name}</h1>
      <p className="mt-2 text-slate-600">สำหรับพาร์ทเนอร์ที่แนะนำ Bisedd</p>
      {error && <p className="mt-4 rounded-lg bg-red-50 p-3 text-red-700">{error}</p>}
      <div className="mt-8 flex flex-col gap-3">
        <a href={`/auth/google/start${q}`} className="rounded-lg border border-slate-300 px-4 py-3 text-center font-semibold hover:bg-slate-50">
          เข้าสู่ระบบด้วย Google
        </a>
        <a href={`/auth/line/start${q}`} className="rounded-lg bg-[#06C755] px-4 py-3 text-center font-semibold text-white hover:opacity-90">
          เข้าสู่ระบบด้วย LINE
        </a>
      </div>
      <p className="mt-10 text-center text-xs text-slate-500">
        <a href="/auth/google/start?staff=1" className="underline">เจ้าหน้าที่ Bisedd</a>
      </p>
    </main>
  );
}
