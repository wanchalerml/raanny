import Link from "next/link";
import { headers } from "next/headers";
import { requireViewer } from "@/lib/server/session";

export default async function AppLayout({ children }: LayoutProps<"/app">) {
  const asked = (await headers()).get("x-raanny-path") ?? "/app";
  const { session, actor } = await requireViewer(asked.startsWith("/app") ? asked : "/app");
  const hasPartner = actor.kind === "partner" && !!actor.partnerId;
  return (
    <div className="mx-auto max-w-3xl px-4 py-6">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-200 pb-4">
        <Link href="/app" className="text-lg font-bold">Raanny</Link>
        {hasPartner && (
          <nav className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <Link href="/app" className="hover:underline">ภาพรวม</Link>
            <Link href="/app/links" className="hover:underline">ลิงก์และ QR</Link>
            <Link href="/app/stats" className="hover:underline">สถิติ</Link>
            <Link href="/app/customers" className="hover:underline">ลูกค้า</Link>
            <Link href="/app/earnings" className="hover:underline">ค่าคอมและการโอน</Link>
            <Link href="/app/kit" className="hover:underline">สื่อและสคริปต์</Link>
            <Link href="/app/guide" className="hover:underline">แนวทาง</Link>
            <Link href="/app/verify" className="hover:underline">ยืนยันตัวตน</Link>
            <Link href="/app/profile" className="hover:underline">โปรไฟล์</Link>
          </nav>
        )}
        <form action="/logout" method="post" className="ml-auto">
          <span className="mr-3 text-sm text-slate-500">{session.displayName ?? session.email ?? ""}</span>
          <button className="text-sm text-slate-600 underline">ออกจากระบบ</button>
        </form>
      </header>
      <div className="pt-6">{children}</div>
    </div>
  );
}
