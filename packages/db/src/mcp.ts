// #mcp-all-raanny (MCP-5): OAuth 2.1 for the Claude connector at raanny.bisedd.com/mcp, and its read-only tools.
// Spec: rrevx docs/cowork/mcp-all-platforms.md MCP-0 + MCP-5 · model: wanchalerml/bisedd services/mcp (FR-940–949).
// Every code and token is kept as sha256 only. A tool runs as the partner of the grant through the same functions as
// the web pages (partner id from the actor, FR-R54b), so a grant can only ever read its own partner's data.
// No money path: no payout, withdrawal, bank account change or approval exists here.
import type { D1Database, D1PreparedStatement } from "./d1-types";
import { DbAuthError, type Actor } from "./actor";
import { auditStatement } from "./audit";
import { myFunnel } from "./bisedd";
import { myCommission } from "./commission";
import { newId, randomToken, sha256Hex } from "./ids";
import { listMyLinks } from "./links";
import { myPayouts } from "./payouts";
import { myProgramEarnings, myPrograms } from "./programs";
import { getSetting } from "./settings";
import { bkkDate } from "./time";

export const MCP_SCOPE = "read";
const CODE_TTL_MS = 5 * 60_000;
const ACCESS_TTL_MS = 3_600_000;
const REFRESH_TTL_MS = 30 * 86_400_000;
/** a rotated refresh token used again within this window is a race of the same client, not a theft */
const REFRESH_GRACE_MS = 30_000;
const RATE_PER_MINUTE = 60;
const CLIENTS_PER_HOUR = 100;

const PREFIX = { code: "rmcp_ac_", access: "rmcp_at_", refresh: "rmcp_rt_" } as const;

function requireSystem(actor: Actor): void {
  if (actor.kind !== "system") throw new DbAuthError("requires a system job");
}

/** Redirect URIs a client may register: Claude (claude.ai / claude.com) over https, or a loopback for local clients. */
export function redirectAllowed(uri: string): boolean {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.hash || u.username || u.password) return false;
  if (u.protocol === "https:") return u.hostname === "claude.ai" || u.hostname === "claude.com";
  if (u.protocol === "http:") return u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
  return false;
}

/** The form-action sources the consent page needs to send the person back to a client (see apps/web lib/csp.ts). */
export const MCP_REDIRECT_SOURCES = ["https://claude.ai", "https://claude.com", "http://localhost:*", "http://127.0.0.1:*"] as const;

type OAuthError = { error: string; error_description?: string };

/** RFC 7591: public clients only (no secret), at most 5 redirect URIs, 100 registrations an hour in all. */
export async function mcpRegisterClient(
  db: D1Database,
  actor: Actor,
  meta: Record<string, unknown>,
  now: number = Date.now(),
): Promise<Record<string, unknown> | OAuthError> {
  requireSystem(actor);
  const uris = meta.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 5 || uris.some((u) => typeof u !== "string" || u.length > 500)) {
    return { error: "invalid_redirect_uri", error_description: "1–5 redirect_uris are required" };
  }
  if (!uris.every((u) => redirectAllowed(u as string))) {
    return { error: "invalid_redirect_uri", error_description: "redirect_uris must be on https://claude.ai, https://claude.com or a loopback address" };
  }
  const method = meta.token_endpoint_auth_method ?? "none";
  if (method !== "none") return { error: "invalid_client_metadata", error_description: "only public clients (token_endpoint_auth_method none)" };
  const grants = meta.grant_types;
  if (grants !== undefined && (!Array.isArray(grants) || grants.some((g) => g !== "authorization_code" && g !== "refresh_token"))) {
    return { error: "invalid_client_metadata", error_description: "grant_types: authorization_code, refresh_token" };
  }
  const name = (typeof meta.client_name === "string" ? meta.client_name : "MCP client").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 100) || "MCP client";
  const recent = await db.prepare(`SELECT count(*) AS n FROM mcp_clients WHERE created_at > ?`).bind(now - 3_600_000).first<{ n: number }>();
  if ((recent?.n ?? 0) >= CLIENTS_PER_HOUR) return { error: "temporarily_unavailable", error_description: "too many registrations, try again later" };
  const id = newId("mcpc");
  await db.prepare(`INSERT INTO mcp_clients (id, name, redirect_uris, created_at) VALUES (?, ?, ?, ?)`).bind(id, name, JSON.stringify(uris), now).run();
  return {
    client_id: id, client_name: name, redirect_uris: uris, client_id_issued_at: Math.floor(now / 1000),
    token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], scope: MCP_SCOPE,
  };
}

/** What the consent page shows, after checking the client and that the redirect URI was registered exactly. */
/** The redirect URI asked for is exactly one the client registered (RFC 6749 §3.1.2.3) and still allowed. */
export function redirectRegistered(registered: readonly string[], uri: string): boolean {
  return redirectAllowed(uri) && registered.includes(uri);
}

export type McpConsentProblem = { problem: "unknown_client" } | { problem: "redirect_mismatch"; asked: string; registered: string[] };

/** Why the consent page cannot go on, for the page to say plainly (client ids and redirect URIs are public values). */
export async function mcpConsentProblem(
  db: D1Database,
  actor: Actor,
  q: { clientId: string; redirectUri: string },
): Promise<McpConsentProblem | null> {
  if (actor.kind !== "partner") throw new DbAuthError("requires a signed-in person");
  const row = await db.prepare(`SELECT redirect_uris FROM mcp_clients WHERE id = ?`).bind(q.clientId).first<{ redirect_uris: string }>();
  if (!row) return { problem: "unknown_client" };
  const registered = JSON.parse(row.redirect_uris) as string[];
  return redirectRegistered(registered, q.redirectUri) ? null : { problem: "redirect_mismatch", asked: q.redirectUri, registered };
}

export async function mcpConsentClient(
  db: D1Database,
  actor: Actor,
  q: { clientId: string; redirectUri: string },
): Promise<{ client_name: string; redirect_host: string } | null> {
  if (actor.kind !== "partner") throw new DbAuthError("requires a signed-in person");
  const row = await db.prepare(`SELECT name, redirect_uris FROM mcp_clients WHERE id = ?`).bind(q.clientId).first<{ name: string; redirect_uris: string }>();
  if (!row || !redirectRegistered(JSON.parse(row.redirect_uris) as string[], q.redirectUri)) return null;
  return { client_name: row.name, redirect_host: new URL(q.redirectUri).host };
}

/** The partner pressed "อนุญาต": a one-use code for 5 minutes, bound to the client, redirect URI and PKCE challenge. */
export async function mcpCreateCode(
  db: D1Database,
  actor: Actor,
  input: { clientId: string; redirectUri: string; codeChallenge: string; codeChallengeMethod: string; scope?: string | null; resource?: string | null },
  now: number = Date.now(),
): Promise<string> {
  if (actor.kind !== "partner" || !actor.partnerId) throw new DbAuthError("requires a partner");
  if (input.codeChallengeMethod !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(input.codeChallenge)) throw new DbAuthError("PKCE S256 is required");
  if (input.scope && !input.scope.split(" ").every((s) => s === MCP_SCOPE)) throw new DbAuthError("unknown scope");
  if (!(await mcpConsentClient(db, actor, input))) throw new DbAuthError("unknown client or redirect_uri");
  const partner = await db.prepare(`SELECT status FROM partners WHERE id = ?`).bind(actor.partnerId).first<{ status: string }>();
  if (!partner || (partner.status !== "active" && partner.status !== "verified")) throw new DbAuthError("partner is not active");
  const code = PREFIX.code + randomToken(32);
  await db.prepare(
    `INSERT INTO mcp_auth_codes (code_hash, client_id, partner_id, user_id, redirect_uri, code_challenge, scope, resource, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(await sha256Hex(code), input.clientId, actor.partnerId, actor.userId, input.redirectUri, input.codeChallenge, MCP_SCOPE,
    input.resource ?? null, now, now + CODE_TTL_MS).run();
  return code;
}

async function pkceS256(verifier: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  let s = "";
  for (const b of digest) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function issueTokens(db: D1Database, grantId: string, now: number): Promise<{ statements: D1PreparedStatement[]; body: Record<string, unknown> }> {
  const access = PREFIX.access + randomToken(32);
  const refresh = PREFIX.refresh + randomToken(32);
  const ins = `INSERT INTO mcp_tokens (token_hash, grant_id, kind, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`;
  return {
    statements: [
      db.prepare(ins).bind(await sha256Hex(access), grantId, "access", now, now + ACCESS_TTL_MS),
      db.prepare(ins).bind(await sha256Hex(refresh), grantId, "refresh", now, now + REFRESH_TTL_MS),
    ],
    body: { access_token: access, token_type: "Bearer", expires_in: ACCESS_TTL_MS / 1000, refresh_token: refresh, scope: MCP_SCOPE },
  };
}

const partnerActor = (g: { user_id: string; partner_id: string }): Actor => ({ kind: "partner", userId: g.user_id, partnerId: g.partner_id });

function revokeGrantStatements(db: D1Database, grantId: string, why: string, now: number): D1PreparedStatement[] {
  return [
    db.prepare(`UPDATE mcp_grants SET revoked_at = ?, revoked_why = ? WHERE id = ? AND revoked_at IS NULL`).bind(now, why, grantId),
    db.prepare(`UPDATE mcp_tokens SET expires_at = min(expires_at, ?) WHERE grant_id = ?`).bind(now, grantId),
  ];
}

/** POST /api/oauth/token: authorization_code (+ PKCE) or refresh_token (rotated; reuse after 30 s revokes the grant). */
export async function mcpToken(
  db: D1Database,
  actor: Actor,
  p: Record<string, string>,
  cfg: { resource: string },
  now: number = Date.now(),
): Promise<Record<string, unknown> | OAuthError> {
  requireSystem(actor);
  if (p.resource && p.resource !== cfg.resource) return { error: "invalid_target", error_description: `resource must be ${cfg.resource}` };

  if (p.grant_type === "authorization_code") {
    if (!p.code || !p.client_id || !p.redirect_uri || !p.code_verifier) {
      return { error: "invalid_request", error_description: "code, client_id, redirect_uri and code_verifier are required" };
    }
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(p.code_verifier)) return { error: "invalid_grant", error_description: "bad code_verifier" };
    const row = await db.prepare(`SELECT * FROM mcp_auth_codes WHERE code_hash = ?`).bind(await sha256Hex(p.code)).first<{
      client_id: string; partner_id: string; user_id: string; redirect_uri: string; code_challenge: string; resource: string | null;
      expires_at: number; used_at: number | null; grant_id: string | null;
    }>();
    if (!row) return { error: "invalid_grant", error_description: "unknown code" };
    if (row.used_at !== null) {
      // OAuth 2.1 §4.1.3: a code used twice may have been stolen — end what the first use gave
      if (row.grant_id) {
        await db.batch([
          ...revokeGrantStatements(db, row.grant_id, "code_reuse", now),
          auditStatement(db, actor, "mcp.revoke", { table: "mcp_grants", id: row.grant_id }, { why: "code_reuse" }, now),
        ]);
      }
      return { error: "invalid_grant", error_description: "code already used" };
    }
    if (row.expires_at <= now) return { error: "invalid_grant", error_description: "code expired" };
    if (row.client_id !== p.client_id || row.redirect_uri !== p.redirect_uri) return { error: "invalid_grant", error_description: "client_id or redirect_uri does not match" };
    if (row.resource && p.resource && row.resource !== p.resource) return { error: "invalid_target" };
    if ((await pkceS256(p.code_verifier)) !== row.code_challenge) return { error: "invalid_grant", error_description: "PKCE verification failed" };
    const partner = await db.prepare(`SELECT status FROM partners WHERE id = ?`).bind(row.partner_id).first<{ status: string }>();
    if (!partner || (partner.status !== "active" && partner.status !== "verified")) return { error: "invalid_grant", error_description: "partner is not active" };
    const grantId = newId("mcpg");
    const tokens = await issueTokens(db, grantId, now);
    const codeHash = await sha256Hex(p.code);
    try {
      // One transaction: the grant is made only while the code is unused, then the code is spent. A racing second use
      // inserts no grant, so its tokens fail their foreign key and the whole batch rolls back.
      await db.batch([
        db.prepare(`INSERT INTO mcp_grants (id, partner_id, user_id, client_id, scope, created_at)
                    SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM mcp_auth_codes WHERE code_hash = ? AND used_at IS NULL)`)
          .bind(grantId, row.partner_id, row.user_id, row.client_id, MCP_SCOPE, now, codeHash),
        db.prepare(`UPDATE mcp_auth_codes SET used_at = ?, grant_id = ? WHERE code_hash = ? AND used_at IS NULL`).bind(now, grantId, codeHash),
        ...tokens.statements,
        auditStatement(db, partnerActor(row), "mcp.grant", { table: "mcp_grants", id: grantId }, { client_id: row.client_id, scope: MCP_SCOPE }, now),
      ]);
    } catch {
      return { error: "invalid_grant", error_description: "code already used" };
    }
    return tokens.body;
  }

  if (p.grant_type === "refresh_token") {
    if (!p.refresh_token) return { error: "invalid_request", error_description: "refresh_token is required" };
    const hash = await sha256Hex(p.refresh_token);
    const row = await db.prepare(
      `SELECT t.grant_id, t.expires_at, t.rotated_at, g.client_id, g.revoked_at, g.partner_id, g.user_id, p.status AS partner_status
       FROM mcp_tokens t JOIN mcp_grants g ON g.id = t.grant_id JOIN partners p ON p.id = g.partner_id
       WHERE t.token_hash = ? AND t.kind = 'refresh'`,
    ).bind(hash).first<{ grant_id: string; expires_at: number; rotated_at: number | null; client_id: string; revoked_at: number | null; partner_id: string; user_id: string; partner_status: string }>();
    if (!row || row.revoked_at !== null) return { error: "invalid_grant", error_description: "unknown or revoked refresh token" };
    if (p.client_id && p.client_id !== row.client_id) return { error: "invalid_grant", error_description: "client_id does not match" };
    if (row.rotated_at !== null) {
      if (now - row.rotated_at > REFRESH_GRACE_MS) {
        await db.batch([
          ...revokeGrantStatements(db, row.grant_id, "refresh_reuse", now),
          auditStatement(db, actor, "mcp.revoke", { table: "mcp_grants", id: row.grant_id }, { why: "refresh_reuse" }, now),
        ]);
      }
      return { error: "invalid_grant", error_description: "refresh token already used" };
    }
    if (row.expires_at <= now) return { error: "invalid_grant", error_description: "refresh token expired" };
    if (row.partner_status !== "active" && row.partner_status !== "verified") return { error: "invalid_grant", error_description: "partner is not active" };
    const tokens = await issueTokens(db, row.grant_id, now);
    const res = await db.batch([
      db.prepare(`UPDATE mcp_tokens SET rotated_at = ? WHERE token_hash = ? AND rotated_at IS NULL`).bind(now, hash),
      // the access tokens issued before stop at once
      db.prepare(`UPDATE mcp_tokens SET expires_at = min(expires_at, ?) WHERE grant_id = ? AND kind = 'access'`).bind(now, row.grant_id),
      ...tokens.statements,
    ]);
    if ((res[0]?.meta?.changes ?? 0) !== 1) return { error: "invalid_grant", error_description: "refresh token already used" };
    return tokens.body;
  }
  return { error: "unsupported_grant_type" };
}

/** RFC 7009: revoking either token ends the whole grant. Unknown tokens are fine (always 200 at the HTTP layer). */
export async function mcpRevokeToken(db: D1Database, actor: Actor, token: string, now: number = Date.now()): Promise<void> {
  requireSystem(actor);
  const row = await db.prepare(`SELECT g.id, g.revoked_at FROM mcp_tokens t JOIN mcp_grants g ON g.id = t.grant_id WHERE t.token_hash = ?`)
    .bind(await sha256Hex(token)).first<{ id: string; revoked_at: number | null }>();
  if (!row || row.revoked_at !== null) return;
  await db.batch([
    ...revokeGrantStatements(db, row.id, "client", now),
    auditStatement(db, actor, "mcp.revoke", { table: "mcp_grants", id: row.id }, { why: "client" }, now),
  ]);
}

export type McpGrant = { grantId: string; partnerId: string; userId: string };
export type McpGate = { ok: true; grant: McpGrant } | { ok: false; error: "invalid_token" | "disabled" | "rate_limited"; message: string; retryAfter?: number };

/** Every request to /mcp: the switch, the access token, the grant, the partner, then 60 a minute. */
export async function mcpGate(db: D1Database, actor: Actor, accessToken: string, now: number = Date.now()): Promise<McpGate> {
  requireSystem(actor);
  // true = everyone · a list of referral codes = only those partners (KOOL's trial from Claude.ai, MCP-0) · else off
  const enabled = await getSetting<unknown>(db, actor, "mcp_enabled", now);
  const disabled = { ok: false, error: "disabled", message: "การเชื่อมต่อ Claude ของ Raanny ยังปิดอยู่ (Raanny connector is turned off)" } as const;
  const trial = Array.isArray(enabled) ? enabled.filter((c): c is string => typeof c === "string").map((c) => c.toUpperCase()) : null;
  if (enabled !== true && !trial?.length) return disabled;
  if (!accessToken.startsWith(PREFIX.access)) return { ok: false, error: "invalid_token", message: "invalid token" };
  const row = await db.prepare(
    `SELECT g.id, g.partner_id, g.user_id, g.revoked_at, g.rate_window, g.rate_count, t.expires_at, p.status AS partner_status,
            (SELECT code FROM referral_codes r WHERE r.partner_id = g.partner_id AND r.is_primary = 1) AS code
     FROM mcp_tokens t JOIN mcp_grants g ON g.id = t.grant_id JOIN partners p ON p.id = g.partner_id
     WHERE t.token_hash = ? AND t.kind = 'access'`,
  ).bind(await sha256Hex(accessToken)).first<{ id: string; partner_id: string; user_id: string; revoked_at: number | null; rate_window: number; rate_count: number; expires_at: number; partner_status: string; code: string | null }>();
  if (!row || row.revoked_at !== null || row.expires_at <= now) return { ok: false, error: "invalid_token", message: "the access token is expired or revoked" };
  if (row.partner_status !== "active" && row.partner_status !== "verified") return { ok: false, error: "invalid_token", message: "partner is not active" };
  if (trial && !(row.code && trial.includes(row.code))) return disabled;
  const fresh = now - row.rate_window >= 60_000;
  const count = fresh ? 1 : row.rate_count + 1;
  if (count > RATE_PER_MINUTE) {
    return { ok: false, error: "rate_limited", message: "เรียกเกิน 60 ครั้งต่อนาที (rate limited)", retryAfter: Math.max(1, Math.ceil((row.rate_window + 60_000 - now) / 1000)) };
  }
  await db.prepare(`UPDATE mcp_grants SET rate_window = ?, rate_count = ?, last_used_at = ? WHERE id = ?`).bind(fresh ? now : row.rate_window, count, now, row.id).run();
  return { ok: true, grant: { grantId: row.id, partnerId: row.partner_id, userId: row.user_id } };
}

// ---------------------------------------------------------------------------------------------------------------
// Tools (read only). Money in baht (2 decimals), days in Bangkok time.
// ---------------------------------------------------------------------------------------------------------------

const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const DAY = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };

export const MCP_TOOLS = [
  {
    name: "my_links",
    title: "ลิงก์และ QR ของฉัน",
    description: "ลิงก์แนะนำของพาร์ทเนอร์ (หน้าหลักและลิงก์ต่อคลิป) พร้อมจำนวนคลิกรวม · Your Raanny referral links with click counts.",
    inputSchema: { type: "object", properties: { include_archived: { type: "boolean" }, cursor: { type: "string" } }, additionalProperties: false },
    annotations: { title: "ลิงก์ของฉัน", ...RO },
  },
  {
    name: "my_stats",
    title: "สถิติของฉัน",
    description: "คลิก ผู้ชมไม่ซ้ำ สมัคร ซื้อครั้งแรก ยอดซื้อ คืนเงิน และค่าคอมโดยประมาณ ตามช่วงวัน (ไม่เกิน 92 วัน, เวลาไทย) · " +
      "Clicks, sign-ups, purchases and estimated commission for a date range (Bangkok days, at most 92).",
    inputSchema: { type: "object", properties: { from: DAY, to: DAY }, additionalProperties: false },
    annotations: { title: "สถิติของฉัน", ...RO },
  },
  {
    name: "my_commissions",
    title: "ค่าคอมและการโอนของฉัน",
    description: "ยอดค่าคอมคงเหลือ ยอดที่รอ แยกตามโปรแกรม และสถานะการโอนแต่ละรอบ (อ่านอย่างเดียว) · Commission balance, per program, and payout statuses (read only).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { title: "ค่าคอมของฉัน", ...RO },
  },
  {
    name: "list_programs",
    title: "โปรแกรมที่เปิดรับ",
    description: "โปรแกรมพาร์ทเนอร์ที่เปิดอยู่ กติกาค่าแนะนำ และสถานะการเข้าร่วมของฉัน · Open partner programs, their commission rules and my enrollment.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { title: "โปรแกรม", ...RO },
  },
] as const;

export const MCP_TOOL_NAMES: ReadonlySet<string> = new Set(MCP_TOOLS.map((t) => t.name));

const baht = (satang: number | null | undefined) => (satang === null || satang === undefined ? null : Math.round(satang) / 100);
const PAGE = 100;

export type McpToolAnswer = { ok: true; result: Record<string, unknown> } | { ok: false; error: string; message: string };

const NOT_HERE =
  "ไม่มีเครื่องมือนี้ใน Raanny connector · การโอนเงิน ถอน แก้บัญชีรับเงิน อนุมัติจ่าย และการตั้งค่า ทำในแอป Raanny เท่านั้น " +
  "(This connector is read only: payouts, bank accounts, approvals and settings are done in the Raanny app.)";

/** tools/call after mcpGate said ok. Audited as mcp.call (tool name and outcome only — never arguments or results). */
export async function mcpCallTool(
  db: D1Database,
  grant: McpGrant,
  name: string,
  args: Record<string, unknown>,
  cfg: { appUrl: string },
  now: number = Date.now(),
): Promise<McpToolAnswer> {
  const actor = partnerActor({ user_id: grant.userId, partner_id: grant.partnerId });
  let answer: McpToolAnswer;
  try {
    answer = MCP_TOOL_NAMES.has(name) ? await runTool(db, actor, grant.partnerId, name, args, cfg, now) : { ok: false, error: "unknown_tool", message: NOT_HERE };
  } catch (e) {
    answer = { ok: false, error: "invalid_arguments", message: e instanceof Error ? e.message : "error" };
  }
  await auditStatement(db, actor, "mcp.call", { table: "mcp_grants", id: grant.grantId },
    { tool: MCP_TOOL_NAMES.has(name) ? name : "(unknown)", ok: answer.ok, ...(answer.ok ? {} : { error: answer.error }) }, now).run();
  return answer;
}

async function runTool(db: D1Database, actor: Actor, partnerId: string, name: string, args: Record<string, unknown>, cfg: { appUrl: string }, now: number): Promise<McpToolAnswer> {
  const app = cfg.appUrl.replace(/\/+$/, "");
  switch (name) {
    case "my_links": {
      const code = await db.prepare(`SELECT code FROM referral_codes WHERE partner_id = ? AND is_primary = 1`).bind(partnerId).first<{ code: string }>();
      const links = await listMyLinks(db, actor, { includeArchived: args.include_archived === true });
      const start = typeof args.cursor === "string" && /^\d{1,5}$/.test(args.cursor) ? Number(args.cursor) : 0;
      const page = links.slice(start, start + PAGE);
      return {
        ok: true,
        result: {
          main_link: code ? `${app}/p/${code.code}` : null,
          code: code?.code ?? null,
          links: page.map((l) => ({
            slug: l.slug, label: l.label, platform: l.platform, program_id: l.program_id,
            url: code ? `${app}/p/${code.code}/${l.slug}` : null, clicks: l.clicks, unique_clicks: l.unique_clicks, archived: l.archived_at !== null,
          })),
          next_cursor: start + PAGE < links.length ? String(start + PAGE) : null,
          app_url: `${app}/app/links`,
        },
      };
    }
    case "my_stats": {
      const to = typeof args.to === "string" ? args.to : bkkDate(now);
      const from = typeof args.from === "string" ? args.from : bkkDate(Date.parse(`${to}T12:00:00+07:00`) - 29 * 86_400_000);
      const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
      if (!(span >= 0) || span > 91) return { ok: false, error: "invalid_arguments", message: "from/to: YYYY-MM-DD, from ≤ to, at most 92 days" };
      const rows = await myFunnel(db, actor, from, to);
      const sum = (k: "clicks" | "unique_clicks" | "signups" | "first_purchases" | "sales_satang" | "refunds_satang" | "commission_satang") =>
        rows.reduce((n, r) => n + (r[k] ?? 0), 0);
      const byDay = new Map<string, { day: string; clicks: number; signups: number; first_purchases: number; sales: number }>();
      for (const r of rows) {
        const d = byDay.get(r.day) ?? { day: r.day, clicks: 0, signups: 0, first_purchases: 0, sales: 0 };
        d.clicks += r.clicks; d.signups += r.signups; d.first_purchases += r.first_purchases; d.sales += r.sales_satang;
        byDay.set(r.day, d);
      }
      return {
        ok: true,
        result: {
          from, to,
          totals: {
            clicks: sum("clicks"), unique_clicks: sum("unique_clicks"), signups: sum("signups"), first_purchases: sum("first_purchases"),
            sales_baht: baht(sum("sales_satang")), refunds_baht: baht(sum("refunds_satang")), commission_estimate_baht: baht(sum("commission_satang")),
          },
          by_day: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)).slice(0, PAGE)
            .map((d) => ({ day: d.day, clicks: d.clicks, signups: d.signups, first_purchases: d.first_purchases, sales_baht: baht(d.sales) })),
          note: "ยอดซื้อ/ซื้อครั้งแรก/ค่าคอม รวมทุกโปรแกรม (Bisedd + โปรแกรมอื่น เช่น cars-tokens) · ยอดซื้อเป็นยอดก่อน VAT ของลูกค้าที่ผูกกับรหัส · ไม่มีข้อมูลระบุตัวผู้ซื้อ · ค่าคอมต่อวันเป็นค่าประมาณ ยอดจริงอยู่ใน my_commissions",
          app_url: `${app}/app/stats?from=${from}&to=${to}`,
        },
      };
    }
    case "my_commissions": {
      const [c, programs, payouts] = await Promise.all([myCommission(db, actor, now), myProgramEarnings(db, actor), myPayouts(db, actor, now)]);
      return {
        ok: true,
        result: {
          balance_baht: baht(c.balance_satang), commission_baht: baht(c.commission_satang), clawback_baht: baht(c.clawback_satang),
          held_baht: baht(c.held_satang), pool_waiting_baht: baht(c.pool_satang), pool_minimum_baht: baht(c.min_satang),
          by_program: programs.map((p) => ({ program_id: p.program_id, name: p.name, earned_baht: baht(p.earned_satang), conversions: p.conversions })),
          payouts: payouts.items.slice(0, PAGE).map((i) => ({
            pay_date: i.pay_date, status: i.status, gross_baht: baht(i.gross_satang), wht_baht: baht(i.wht_satang), vat_baht: baht(i.vat_satang),
            net_baht: baht(i.net_satang), paid_at: i.paid_at ? new Date(i.paid_at + 7 * 3_600_000).toISOString().slice(0, 19) + "+07:00" : null,
            wht_cert_no: i.wht_cert_no, needs_tax_invoice: i.needs_tax_invoice,
          })),
          years: payouts.years.map((y) => ({ year: y.year, gross_baht: baht(y.gross), wht_baht: baht(y.wht), net_baht: baht(y.net) })),
          note: "อ่านอย่างเดียว · การโอน ใบกำกับภาษี และบัญชีรับเงิน จัดการในแอปเท่านั้น · ไม่มีการรับประกันรายได้",
          app_url: `${app}/app/earnings`,
        },
      };
    }
    case "list_programs": {
      const programs = await myPrograms(db, actor);
      return {
        ok: true,
        result: {
          programs: programs.slice(0, PAGE).map((p) => ({
            id: p.id, name: p.name, seller: p.seller_name, tagline: p.tagline, rule: p.rule, attribution_days: p.attribution_days,
            bind_months: p.bind_months, my_enrollment: p.enrollment,
          })),
          note: "ค่าคอมชั้นเดียว ไม่มีการรับประกันรายได้ · เข้าร่วม/ยอมรับข้อกำหนดทำในแอป",
          app_url: `${app}/app/programs`,
        },
      };
    }
  }
  return { ok: false, error: "unknown_tool", message: NOT_HERE };
}

// ---------------------------------------------------------------------------------------------------------------
// The partner's own list (หน้า โปรไฟล์ › การเชื่อมต่อ AI) and revoke.
// ---------------------------------------------------------------------------------------------------------------

export type MyMcpGrant = { id: string; client_name: string; created_at: number; last_used_at: number | null };

export async function myMcpGrants(db: D1Database, actor: Actor, now: number = Date.now()): Promise<MyMcpGrant[]> {
  if (actor.kind !== "partner" || !actor.partnerId) return [];
  const { results } = await db.prepare(
    `SELECT g.id, c.name AS client_name, g.created_at, g.last_used_at FROM mcp_grants g JOIN mcp_clients c ON c.id = g.client_id
     WHERE g.partner_id = ? AND g.revoked_at IS NULL
       AND EXISTS (SELECT 1 FROM mcp_tokens t WHERE t.grant_id = g.id AND t.kind = 'refresh' AND t.rotated_at IS NULL AND t.expires_at > ?)
     ORDER BY g.created_at DESC LIMIT 50`,
  ).bind(actor.partnerId, now).all<MyMcpGrant>();
  return results;
}

/** Only the partner's own grant; takes effect on the next request. */
export async function revokeMyMcpGrant(db: D1Database, actor: Actor, grantId: string, now: number = Date.now()): Promise<boolean> {
  if (actor.kind !== "partner" || !actor.partnerId) throw new DbAuthError("requires a partner");
  const g = await db.prepare(`SELECT id FROM mcp_grants WHERE id = ? AND partner_id = ? AND revoked_at IS NULL`).bind(grantId, actor.partnerId).first<{ id: string }>();
  if (!g) return false;
  await db.batch([
    ...revokeGrantStatements(db, g.id, "partner", now),
    auditStatement(db, actor, "mcp.revoke", { table: "mcp_grants", id: g.id }, { why: "partner" }, now),
  ]);
  return true;
}
