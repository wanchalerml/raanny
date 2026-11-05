import { dataKeysFromEnv, DbAuthError, DbInputError, transferCsv } from "@raanny/db";
import { getEnv } from "@/lib/server/env";
import { getViewer } from "@/lib/server/session";

// FR-R34: the transfer file of an approved run, for payout approvers only (the download is audited in @raanny/db).
export async function GET(request: Request) {
  const viewer = await getViewer();
  if (!viewer) return new Response("sign in first", { status: 401 });
  const env = await getEnv();
  const batch = new URL(request.url).searchParams.get("batch") ?? "";
  try {
    const csv = await transferCsv(env.DB, viewer.actor, batch, dataKeysFromEnv(env));
    return new Response(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="raanny-transfer-${batch}.csv"`,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof DbAuthError) return new Response("forbidden", { status: 403 });
    if (e instanceof DbInputError) return new Response(e.message, { status: 400 });
    throw e;
  }
}
