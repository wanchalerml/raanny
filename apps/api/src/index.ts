// raanny-api Worker (docs/SPEC-D1.md): Bisedd's code lookup (IC-02) and webhooks (IC-03), the nightly comparison
// with Bisedd (IC-04, FR-R56) and the cron jobs (FR-R60–R62). Every database call goes through @raanny/db.
import {
  bkkDate, lookupCodeForBisedd, previousDay, processInboundEvents, queueCloseDays, rateLimit, reconcileDay, recordInboundEvent,
  recordReconcileError, runCloses, sha256Hex, type Actor, type D1Database, type Envelope, envelopeProblem,
} from "@raanny/db";
import { safeEqual, verifySignature } from "./signature";

export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  APP_URL: string;
  /** IC-04 base, e.g. https://api.bisedd.com */
  BISEDD_API_URL?: string;
  // Worker secrets (IC-08), set by Kelvin; never in the repo.
  BISEDD_WEBHOOK_SECRET?: string;
  RAANNY_LOOKUP_KEY?: string;
  /** The previous lookup key, accepted while Bisedd switches to the new one. */
  RAANNY_LOOKUP_KEY_PREVIOUS?: string;
  BISEDD_PARTNER_API_KEY?: string;
}

const JSON_HEADERS: Record<string, string> = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  // API responses are never HTML, so nothing here may run or be framed (FR-R50).
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

const BISEDD: Actor = { kind: "bisedd" };
const MAX_BODY = 256 * 1024;

async function clientKey(request: Request, scope: string): Promise<string> {
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  return `${scope}:${(await sha256Hex(ip)).slice(0, 32)}`;
}

/** IC-02: GET /api/v1/codes/<code>, Authorization: Bearer RAANNY_LOOKUP_KEY. */
async function codeLookup(request: Request, env: Env, rawCode: string): Promise<Response> {
  const keys = [env.RAANNY_LOOKUP_KEY, env.RAANNY_LOOKUP_KEY_PREVIOUS].filter((k): k is string => !!k && k.length >= 16);
  if (!keys.length) return json({ error: "not_configured" }, 503);
  const given = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  let ok = false;
  for (const k of keys) if (await safeEqual(given, k)) ok = true;
  if (!ok) {
    // FR-R53: guessing the key is slowed down per client
    if (!(await rateLimit(env.DB, await clientKey(request, "lookup-401"), 30, 600_000))) return json({ error: "rate_limited" }, 429);
    return json({ error: "unauthorized" }, 401);
  }
  let code: string;
  try {
    code = decodeURIComponent(rawCode);
  } catch {
    return json({ error: "not_found" }, 404);
  }
  const found = await lookupCodeForBisedd(env.DB, BISEDD, code);
  return found ? json(found) : json({ error: "not_found" }, 404);
}

/** IC-03 / FR-R62: verify the signature on the raw body, store the event, answer 200. Processing is in the cron. */
async function biseddEvent(request: Request, env: Env): Promise<Response> {
  if (!env.BISEDD_WEBHOOK_SECRET) return json({ error: "not_configured" }, 503);
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY) return json({ error: "too_large" }, 413);
  const body = await request.text();
  if (body.length > MAX_BODY) return json({ error: "too_large" }, 413);
  const check = await verifySignature(request.headers.get("bisedd-signature"), body, env.BISEDD_WEBHOOK_SECRET, Date.now());
  if (check !== "ok") {
    console.warn(JSON.stringify({ webhook: "rejected", reason: check }));
    return json({ error: "invalid_signature", reason: check }, 400);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const problem = envelopeProblem(parsed);
  if (problem) return json({ error: "invalid_event", field: problem }, 400);
  const { duplicate } = await recordInboundEvent(env.DB, BISEDD, parsed as Envelope);
  return json({ received: true, duplicate });
}

async function fetchBiseddList(env: Env, list: "payments" | "refunds", day: string): Promise<unknown[]> {
  const res = await fetch(`${env.BISEDD_API_URL}/partner/v1/${list}?date=${day}`, {
    headers: { authorization: `Bearer ${env.BISEDD_PARTNER_API_KEY}`, accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Bisedd ${list} ${res.status}`);
  const body = (await res.json()) as { object?: string; date?: string; data?: unknown };
  if (body.object !== "list" || body.date !== day || !Array.isArray(body.data)) throw new Error(`Bisedd ${list}: not a list for ${day}`);
  return body.data;
}

/** FR-R56 / IC-04 at 00:10 Bangkok: compare the day that just ended with Bisedd's lists. */
export async function reconcileYesterday(env: Env, at: number): Promise<unknown> {
  const actor: Actor = { kind: "system", job: "reconcile" };
  const day = previousDay(bkkDate(at));
  if (!env.BISEDD_API_URL || !env.BISEDD_PARTNER_API_KEY) {
    await recordReconcileError(env.DB, actor, day, "BISEDD_API_URL or BISEDD_PARTNER_API_KEY is not set", at);
    return { day, status: "error", error: "not_configured" };
  }
  try {
    const [payments, refunds] = await Promise.all([fetchBiseddList(env, "payments", day), fetchBiseddList(env, "refunds", day)]);
    const r = await reconcileDay(env.DB, actor, day, { payments, refunds }, at);
    return { day, status: r.status, added: r.added, mismatches: r.mismatches.length };
  } catch (e) {
    await recordReconcileError(env.DB, actor, day, String(e), at);
    return { day, status: "error", error: String(e).slice(0, 200) };
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/healthz" && request.method === "GET") {
      return json({ ok: true, service: "raanny-api" });
    }
    const code = url.pathname.match(/^\/api\/v1\/codes\/([^/]{1,100})$/);
    if (code && request.method === "GET") return codeLookup(request, env, code[1]);
    if (url.pathname === "/api/v1/bisedd/events" && request.method === "POST") return biseddEvent(request, env);
    return json({ error: "not_found" }, 404);
  },

  // FR-R60: */5 = the inbox (FR-R62), then any close still open · 17:10 UTC = 00:10 Bangkok: the nightly comparison
  // (FR-R56), the inbox, then queue and start the close of the day that just ended (FR-R22, R29). A close that does
  // not finish in one run (10 partners at a time, Workers Free 10 ms CPU) continues every 5 minutes.
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    const now = Math.max(Date.now(), controller.scheduledTime);
    const log: Record<string, unknown> = { cron: controller.cron, at: controller.scheduledTime };
    const nightly = controller.cron === "10 17 * * *";
    if (nightly) log.reconcile = await reconcileYesterday(env, controller.scheduledTime);
    log.inbox = await processInboundEvents(env.DB, { kind: "system", job: "inbox" }, { now });
    const closer: Actor = { kind: "system", job: "close" };
    if (nightly) log.queued = await queueCloseDays(env.DB, closer, previousDay(bkkDate(now)), now);
    log.close = await runCloses(env.DB, closer, { now });
    console.log(JSON.stringify(log));
  },
} satisfies ExportedHandler<Env>;
