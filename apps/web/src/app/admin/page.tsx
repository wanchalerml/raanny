import { redirect } from "next/navigation";
import { getSetting } from "@raanny/db";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";

// SPEC-D1 FR-R01f: staff landing page. The admin tools arrive in R5.
export default async function AdminHome() {
  const { actor } = await requireViewer("/admin");
  if (actor.kind !== "staff") redirect("/app");
  const { DB } = await getEnv();
  const signup = await getSetting<string>(DB, actor, "partner_signup");
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-bold">เจ้าหน้าที่ Raanny</h1>
      <p className="mt-2 text-slate-700">{actor.email} · บทบาท: {actor.roles.join(", ")}</p>
      <p className="mt-4 text-slate-700">การรับสมัครพาร์ทเนอร์: <span className="font-mono">{signup}</span></p>
      <p className="mt-6 text-sm text-slate-500">เครื่องมือแอดมินมาใน R5</p>
    </main>
  );
}
