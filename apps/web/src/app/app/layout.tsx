import Link from "next/link";
import { headers } from "next/headers";
import { requireViewer } from "@/lib/server/session";

const NAV: { href: string; label: string }[] = [
  { href: "/app", label: "ภาพรวม" },
  { href: "/app/programs", label: "โปรแกรม" },
  { href: "/app/links", label: "ลิงก์และ QR" },
  { href: "/app/stats", label: "สถิติ" },
  { href: "/app/customers", label: "ลูกค้า" },
  { href: "/app/earnings", label: "ค่าคอมและการโอน" },
  { href: "/app/kit", label: "สื่อและสคริปต์" },
  { href: "/app/guide", label: "แนวทาง" },
  { href: "/app/verify", label: "ยืนยันตัวตน" },
  { href: "/app/profile", label: "โปรไฟล์" },
];

export default async function AppLayout({ children }: LayoutProps<"/app">) {
  const asked = (await headers()).get("x-raanny-path") ?? "/app";
  const { session, actor } = await requireViewer(asked.startsWith("/app") ? asked : "/app");
  const hasPartner = actor.kind === "partner" && !!actor.partnerId;
  const path = asked.split("?")[0];
  const current = (href: string) => (href === "/app" ? path === "/app" : path === href || path.startsWith(`${href}/`));
  const who = session.displayName ?? session.email ?? "";
  return (
    <div className="pb-6">
      <header className="sticky top-0 z-20 border-b border-white/5 bg-[#07070d]/70 backdrop-blur-xl">
        <div className="mx-auto max-w-5xl px-4 pt-2 sm:pt-4">
        <div className="flex items-center gap-3">
          <Link href="/app" className="flex items-center gap-2.5 pointer-coarse:py-1.5" aria-label="Raanny ภาพรวม">
            <span className="logo-mark" aria-hidden>R</span>
            <span className="text-lg font-bold tracking-tight">Raanny</span>
            <span className="hidden rounded-full border border-white/10 px-2 py-0.5 text-xs font-semibold uppercase tracking-wider text-slate-500 sm:inline">Partner</span>
          </Link>
          <form action="/logout" method="post" className="ml-auto flex items-center gap-3">
            {who && (
              <span className="hidden items-center gap-2 text-sm text-slate-600 sm:flex">
                <span className="grid h-7 w-7 place-items-center rounded-full bg-white/10 text-xs font-bold text-slate-800" aria-hidden>{who.slice(0, 1).toUpperCase()}</span>
                {who}
              </span>
            )}
            <button className="rounded-full border border-white/10 px-3 py-1 text-xs text-slate-600 hover:border-white/20 hover:text-slate-900">ออกจากระบบ</button>
          </form>
        </div>
        {hasPartner ? (
          <nav className="nav-scroll -mx-1 mt-1 flex gap-1 overflow-x-auto px-1 pb-2 sm:mt-3 sm:pb-3" aria-label="เมนูพาร์ทเนอร์">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} className="nav-pill" aria-current={current(n.href) ? "page" : undefined}>{n.label}</Link>
            ))}
          </nav>
        ) : <div className="pb-4" />}
        </div>
      </header>
      <div className="mx-auto max-w-5xl px-4 pt-8">{children}</div>
    </div>
  );
}
