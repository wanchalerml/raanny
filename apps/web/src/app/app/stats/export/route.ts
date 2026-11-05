import { getMyPartner, listMyLinks, myFunnel } from "@raanny/db";
import { getEnv } from "@/lib/server/env";
import { getViewer } from "@/lib/server/session";
import { lastDays } from "@/lib/server/landing-view";
import { pickRange, statsCsv, type LinkInfo } from "@/lib/stats";

// FR-R40: the partner's own statistics as CSV (one row per day and source). Only the signed-in partner's numbers.
export async function GET(request: Request) {
  const viewer = await getViewer();
  if (!viewer) return new Response("sign in first", { status: 401 });
  const { DB } = await getEnv();
  if (!(await getMyPartner(DB, viewer.actor))) return new Response("not a partner", { status: 403 });
  const sp = new URL(request.url).searchParams;
  const { from, to } = pickRange({ from: sp.get("from") ?? undefined, to: sp.get("to") ?? undefined }, lastDays(1).to);
  const [rows, links] = await Promise.all([myFunnel(DB, viewer.actor, from, to), listMyLinks(DB, viewer.actor, { includeArchived: true })]);
  const csv = statsCsv(rows, new Map<string, LinkInfo>(links.map((l) => [l.id, { id: l.id, slug: l.slug, platform: l.platform }])));
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="raanny-stats-${from}-${to}.csv"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
