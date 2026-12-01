// raanny-api Worker (docs/SPEC-D1.md): Bisedd's code lookup (IC-02) and webhooks (IC-03), the nightly comparison
// with Bisedd (IC-04, FR-R56) and the cron jobs (FR-R60–R62). Every database call goes through @raanny/db.
import {
  actorForSession, jobsStatus, schemaStatus, applyPricing, bkkDate, createPayoutBatch, dataKeysFromEnv, draftBatchesToPrice, markSynced, PAY_RUN_HOUR_BKK,
  pendingBiseddSync, recordPriceError, KIT_KINDS, KIT_TYPES, MAX_KIT_BYTES, newKitKey, openKitAsset, recordKitAsset, hasRole, FILE_PURPOSES, FILE_TYPES, getSessionUser, lookupCodeForBisedd, MAX_FILE_BYTES, newFileKey, openFile, recordFile, previousDay, processInboundEvents, queueCloseDays, rateLimit, reconcileDay, recordInboundEvent,
  recordReconcileError, runCloses, sha256Hex, type Actor, type D1Database, type Envelope, envelopeProblem,
  envelopeV2Problem, getProgram, recordProgramEvent, type EnvelopeV2,
} from "@raanny/db";
import { safeEqual, verifySignature } from "./signature";
import { MAX_OCR_BYTES, OCR_MODEL_DEFAULT, OCR_PROMPT, parseIdCard, toBase64 } from "./ocr";
import { handleMcpRoutes, isMcpPath } from "./mcp";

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
  /** Workers AI (reads an ID card photo to prefill the form) */
  AI?: Ai;
  RAANNY_OCR_MODEL?: string;
  /** FR-R64: decrypts the payee's tax ID for IC-05 (same value as raanny-web's) */
  RAANNY_DATA_KEY?: string;
  /** IC-12 (M1): one signing secret per program that sends its own events, named by programs.webhook_secret_ref */
  [secret: `PROGRAM_SECRET_${string}`]: string | undefined;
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
const SESSION_COOKIE = "__Host-raanny_session";

/** The signed-in viewer from Raanny's own session cookie (FR-R52: never a bisedd_* cookie). */
async function viewer(request: Request, env: Env): Promise<Actor | null> {
  const cookie = request.headers.get("cookie") ?? "";
  const m = cookie.split(/;\s*/).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  const session = await getSessionUser(env.DB, m ? decodeURIComponent(m.slice(SESSION_COOKIE.length + 1)) : null);
  return session ? actorForSession(env.DB, session) : null;
}

/** FR-R63: PUT /api/v1/files?purpose=… with the raw file as the body (streamed to R2, never parsed here). */
async function uploadFile(request: Request, env: Env, url: URL): Promise<Response> {
  // FR-R01d: changes only from Raanny's own pages
  if (request.headers.get("origin") !== env.APP_URL) return json({ error: "bad_origin" }, 403);
  const actor = await viewer(request, env);
  if (!actor || actor.kind !== "partner" || !actor.partnerId) return json({ error: "unauthorized" }, 401);
  const purpose = url.searchParams.get("purpose") ?? "";
  const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const size = Number(request.headers.get("content-length") ?? "0");
  if (!(FILE_PURPOSES as readonly string[]).includes(purpose)) return json({ error: "bad_purpose" }, 400);
  if (!(FILE_TYPES as readonly string[]).includes(type)) return json({ error: "bad_type", message: "รับเฉพาะ JPG, PNG หรือ PDF" }, 415);
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_FILE_BYTES || !request.body) return json({ error: "bad_size", message: "ไฟล์ต้องไม่เกิน 5 MB" }, 413);
  if (!(await rateLimit(env.DB, `upload:${actor.partnerId}`, 40, 3_600_000))) return json({ error: "rate_limited" }, 429);
  const { id, r2Key } = newFileKey(actor.partnerId);
  await env.FILES.put(r2Key, request.body, { httpMetadata: { contentType: type } });
  await recordFile(env.DB, actor, { id, r2Key, purpose, contentType: type, sizeBytes: size });
  return json({ id }, 201);
}

/** FR-R43: PUT /api/v1/kit?kind=…&title=… (admins) — the raw file streamed into R2 as a draft. */
async function uploadKit(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.headers.get("origin") !== env.APP_URL) return json({ error: "bad_origin" }, 403);
  const actor = await viewer(request, env);
  if (!actor || !hasRole(actor, "admin")) return json({ error: "unauthorized" }, 401);
  const kind = url.searchParams.get("kind") ?? "";
  const title = (url.searchParams.get("title") ?? "").slice(0, 120);
  const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const size = Number(request.headers.get("content-length") ?? "0");
  if (!(KIT_KINDS as readonly string[]).includes(kind)) return json({ error: "bad_kind" }, 400);
  if (!(KIT_TYPES as readonly string[]).includes(type)) return json({ error: "bad_type", message: "รับ JPG, PNG, SVG, PDF, MP4" }, 415);
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_KIT_BYTES || !request.body) return json({ error: "bad_size", message: "ไฟล์ต้องไม่เกิน 100 MB" }, 413);
  const { id, r2Key } = newKitKey();
  await env.FILES.put(r2Key, request.body, { httpMetadata: { contentType: type } });
  await recordKitAsset(env.DB, actor, { id, r2Key, kind, title, contentType: type, sizeBytes: size });
  return json({ id }, 201);
}

/** FR-R43: GET /api/v1/kit/<id> for signed-in partners (published files) and staff. Always a download. */
async function downloadKit(request: Request, env: Env, id: string): Promise<Response> {
  const actor = await viewer(request, env);
  if (!actor) return json({ error: "unauthorized" }, 401);
  const f = await openKitAsset(env.DB, actor, id);
  if (!f) return json({ error: "not_found" }, 404);
  const obj = await env.FILES.get(f.r2Key);
  if (!obj) return json({ error: "not_found" }, 404);
  const ext = { "image/jpeg": "jpg", "image/png": "png", "image/svg+xml": "svg", "application/pdf": "pdf", "video/mp4": "mp4" }[f.contentType] ?? "bin";
  return new Response(obj.body, {
    headers: {
      "content-type": f.contentType,
      "content-disposition": `attachment; filename="raanny-${id}.${ext}"`,
      "cache-control": "private, max-age=300",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}

/**
 * POST /api/v1/ocr/id-card: a downscaled JPEG of the front of a Thai ID card → {name, tax_id, address} to prefill
 * /app/verify (Kelvin 5 Nov 2569). Signed-in partner + Raanny's Origin · 20 reads/hour · nothing stored or logged.
 */
async function readIdCard(request: Request, env: Env): Promise<Response> {
  if (request.headers.get("origin") !== env.APP_URL) return json({ error: "bad_origin" }, 403);
  const actor = await viewer(request, env);
  if (!actor || actor.kind !== "partner" || !actor.partnerId) return json({ error: "unauthorized" }, 401);
  if (!env.AI) return json({ error: "not_configured" }, 503);
  const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "image/jpeg") return json({ error: "bad_type" }, 415);
  if (Number(request.headers.get("content-length") ?? "0") > MAX_OCR_BYTES) return json({ error: "too_large" }, 413);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_OCR_BYTES) return json({ error: "too_large" }, 413);
  if (!(await rateLimit(env.DB, `ocr:${actor.partnerId}`, 20, 3_600_000))) return json({ error: "rate_limited" }, 429);
  try {
    const out = (await env.AI.run((env.RAANNY_OCR_MODEL || OCR_MODEL_DEFAULT) as keyof AiModels, {
      messages: [{ role: "user", content: [
        { type: "text", text: OCR_PROMPT },
        { type: "image_url", image_url: { url: `data:image/jpeg;base64,${toBase64(bytes)}` } },
      ] }],
      max_tokens: 400,
      temperature: 0,
    } as never)) as { response?: unknown };
    return json(parseIdCard(out?.response));
  } catch (e) {
    console.warn(JSON.stringify({ ocr: "failed", error: String(e).slice(0, 200) }));
    return json({ error: "read_failed" }, 502);
  }
}

/** FR-R09/R63: GET /api/v1/files/<id> for the owner or a reviewer; opened as a sandboxed download, audited. */
async function downloadFile(request: Request, env: Env, id: string): Promise<Response> {
  const actor = await viewer(request, env);
  if (!actor) return json({ error: "unauthorized" }, 401);
  const f = await openFile(env.DB, actor, id);
  if (!f) return json({ error: "not_found" }, 404);
  const obj = await env.FILES.get(f.r2Key);
  if (!obj) return json({ error: "not_found" }, 404);
  return new Response(obj.body, {
    headers: {
      "content-type": f.contentType,
      "content-disposition": f.contentType === "application/pdf" ? `attachment; filename="${id}.pdf"` : "inline",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      "cross-origin-resource-policy": "same-origin",
      "referrer-policy": "no-referrer",
    },
  });
}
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

/**
 * IC-12 (M1, Partner API 2026-12): {id, type, program, created_at, api_version, livemode, data} signed with
 * Bisedd-Signature (Bisedd, any program — M2) or Raanny-Signature (the program's own secret, same scheme as IC-03).
 * The body is parsed before the check only to know which program's secret to use; nothing is stored unless it matches.
 */
async function programEvent(request: Request, env: Env): Promise<Response> {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY) return json({ error: "too_large" }, 413);
  const body = await request.text();
  if (body.length > MAX_BODY) return json({ error: "too_large" }, 413);
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const problem = envelopeV2Problem(parsed);
  if (problem) return json({ error: "invalid_event", field: problem }, 400);
  const e = parsed as EnvelopeV2;
  const program = await getProgram(env.DB, e.program);
  if (!program) {
    console.warn(JSON.stringify({ webhook: "unknown_program", program: e.program }));
    return json({ error: "invalid_event", field: "program" }, 400);
  }
  const biseddHeader = request.headers.get("bisedd-signature");
  let actor: Actor;
  let secret: string | undefined;
  if (biseddHeader) {
    secret = env.BISEDD_WEBHOOK_SECRET;
    actor = BISEDD;
  } else {
    secret = program.webhook_secret_ref ? env[program.webhook_secret_ref as `PROGRAM_SECRET_${string}`] : undefined;
    actor = { kind: "system", job: `program:${program.id}` };
  }
  if (!secret) return json({ error: "not_configured" }, 503);
  const check = await verifySignature(biseddHeader ?? request.headers.get("raanny-signature"), body, secret, Date.now());
  if (check !== "ok") {
    console.warn(JSON.stringify({ webhook: "rejected", program: program.id, reason: check }));
    // 401, not 400: a bad signature is usually a secret being set or rotated, so the sender retries (RAANNY-B3:
    // Bisedd retries 401/403/408/429/5xx and stops on 400/404/409/410/422)
    return json({ error: "invalid_signature", reason: check }, 401);
  }
  const r = await recordProgramEvent(env.DB, actor, e);
  return json({ received: true, duplicate: r.duplicate, test: r.test });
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

/** IC-05 / IC-06 with Bisedd (R4): price draft runs, then tell Bisedd about transfers and voids. */
export async function payoutJobs(env: Env, now: number): Promise<Record<string, unknown>> {
  const actor: Actor = { kind: "system", job: "payouts" };
  const out: Record<string, unknown> = {};
  const bkkHour = new Date(now + 7 * 3_600_000).getUTCHours();
  if (bkkHour >= PAY_RUN_HOUR_BKK) out.made = await createPayoutBatch(env.DB, actor, bkkDate(now), now);
  const keys = dataKeysFromEnv(env);
  if (!env.BISEDD_API_URL || !env.BISEDD_PARTNER_API_KEY || !keys) return { ...out, bisedd: "not_configured" };
  const headers = { authorization: `Bearer ${env.BISEDD_PARTNER_API_KEY}`, "content-type": "application/json", accept: "application/json" };
  const priced: string[] = [];
  for (const req of await draftBatchesToPrice(env.DB, actor, keys)) {
    try {
      const res = await fetch(`${env.BISEDD_API_URL}/partner/v1/payouts`, {
        method: "POST", headers: { ...headers, "idempotency-key": req.batch_id }, body: JSON.stringify(req), signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`Bisedd payouts ${res.status}`);
      const problem = await applyPricing(env.DB, actor, req, await res.json(), now);
      priced.push(problem ? `${req.batch_id}: ${problem}` : req.batch_id);
    } catch (e) {
      await recordPriceError(env.DB, actor, req.batch_id, String(e));
      priced.push(`${req.batch_id}: ${String(e).slice(0, 100)}`);
    }
  }
  const synced: string[] = [];
  for (const job of await pendingBiseddSync(env.DB, actor)) {
    try {
      const res = await fetch(`${env.BISEDD_API_URL}/partner/v1/payouts/${job.item_id}/${job.action}`, {
        method: "POST", headers: { ...headers, "idempotency-key": `${job.item_id}:${job.action}` },
        body: JSON.stringify(job.action === "paid" ? { paid_at: job.paid_at, bank_ref: job.bank_ref, amount_satang: job.amount_satang } : {}),
        signal: AbortSignal.timeout(15_000),
      });
      await markSynced(env.DB, actor, job.item_id, res.ok ? null : `Bisedd ${job.action} ${res.status}`);
      synced.push(`${job.item_id}:${res.status}`);
    } catch (e) {
      await markSynced(env.DB, actor, job.item_id, String(e));
    }
  }
  return { ...out, priced, synced };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    // #mcp-all-raanny (MCP-5): /mcp, /.well-known/oauth-* and /api/oauth/* (the Claude connector)
    if (isMcpPath(url.pathname)) return handleMcpRoutes(request, env);
    if (url.pathname === "/api/healthz" && request.method === "GET") {
      // which migrations really ran (table names only), so a deploy can be checked from outside
      const schema = await schemaStatus(env.DB).catch(() => null);
      // background jobs: days, statuses and counts only (no partner, no amount)
      const jobs = schema?.missing.length === 0 ? await jobsStatus(env.DB).catch(() => null) : null;
      return json({ ok: true, service: "raanny-api", schema, jobs });
    }
    const code = url.pathname.match(/^\/api\/v1\/codes\/([^/]{1,100})$/);
    if (code && request.method === "GET") return codeLookup(request, env, code[1]);
    if (url.pathname === "/api/v1/bisedd/events" && request.method === "POST") return biseddEvent(request, env);
    if (url.pathname === "/api/v1/events" && request.method === "POST") return programEvent(request, env);
    if (url.pathname === "/api/v1/files" && request.method === "PUT") return uploadFile(request, env, url);
    const file = url.pathname.match(/^\/api\/v1\/files\/(f_[a-z0-9]{20})$/);
    if (file && request.method === "GET") return downloadFile(request, env, file[1]);
    if (url.pathname === "/api/v1/kit" && request.method === "PUT") return uploadKit(request, env, url);
    if (url.pathname === "/api/v1/ocr/id-card" && request.method === "POST") return readIdCard(request, env);
    const kit = url.pathname.match(/^\/api\/v1\/kit\/(ka_[a-z0-9]{20})$/);
    if (kit && request.method === "GET") return downloadKit(request, env, kit[1]);
    return json({ error: "not_found" }, 404);
  },

  // FR-R60: */5 = the inbox (FR-R62), then any close still open · 17:10 UTC = 00:10 Bangkok: the nightly comparison
  // (FR-R56), the inbox, then queue and start the close of the day that just ended (FR-R22, R29). A close that does
  // not finish in one run (10 partners at a time, Workers Free 10 ms CPU) continues every 5 minutes.
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    const now = Math.max(Date.now(), controller.scheduledTime);
    const log: Record<string, unknown> = { cron: controller.cron, at: controller.scheduledTime };
    const errors: Record<string, string> = {};
    // every step runs even if an earlier one fails (e.g. a table not migrated yet); failures are logged
    const step = async (name: string, run: () => Promise<unknown>) => {
      try {
        log[name] = await run();
      } catch (e) {
        errors[name] = String(e).slice(0, 300);
      }
    };
    const nightly = controller.cron === "10 17 * * *";
    const closer: Actor = { kind: "system", job: "close" };
    if (nightly) await step("reconcile", () => reconcileYesterday(env, controller.scheduledTime));
    await step("inbox", () => processInboundEvents(env.DB, { kind: "system", job: "inbox" }, { now }));
    if (nightly) await step("queued", () => queueCloseDays(env.DB, closer, previousDay(bkkDate(now)), now));
    await step("close", () => runCloses(env.DB, closer, { now }));
    await step("payouts", () => payoutJobs(env, now));
    if (Object.keys(errors).length) {
      log.errors = errors;
      console.error(JSON.stringify(log));
    } else {
      console.log(JSON.stringify(log));
    }
  },
} satisfies ExportedHandler<Env>;
