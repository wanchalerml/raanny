/**
 * #mcp-all-raanny (MCP-5): the Claude connector on raanny.bisedd.com — model: wanchalerml/bisedd services/mcp.
 *   GET  /.well-known/oauth-protected-resource[/mcp]   RFC 9728
 *   GET  /.well-known/oauth-authorization-server[/…]   RFC 8414
 *   POST /api/oauth/register (RFC 7591) · POST /api/oauth/token · POST /api/oauth/revoke (RFC 7009)
 *   GET  /oauth/authorize is the consent page of raanny-web (the partner's sign-in cookie lives there)
 *   POST /mcp   MCP Streamable HTTP, one JSON answer per message (no SSE, no session) · GET/DELETE /mcp → 405
 * Codes and tokens are made, checked and kept (as sha256) by @raanny/db (migration 0012). Nothing secret is logged:
 * never a token, a code, arguments or results — only the method, the tool name and the outcome.
 */
import {
  MCP_SCOPE, MCP_TOOL_NAMES, MCP_TOOLS, mcpCallTool, mcpGate, mcpRegisterClient, mcpRevokeToken, mcpToken, type Actor,
} from "@raanny/db";

export const SERVER_VERSION = "2026-12-02";
/** Newest first. A client asking for another version gets the newest (MCP lifecycle: version negotiation). */
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;

export const INSTRUCTIONS =
  "Raanny (raanny.bisedd.com) — โปรแกรมพาร์ทเนอร์แนะนำ Bisedd ให้บริการโดย Bisedd. เครื่องมือชุดนี้อ่านอย่างเดียวในนามพาร์ทเนอร์ที่เชื่อมต่อ " +
  "(เห็นเท่าที่พาร์ทเนอร์เห็นในแอป ไม่มีข้อมูลระบุตัวผู้ซื้อ). เงินเป็นบาท วันที่เป็นเวลาไทย. ค่าคอมชั้นเดียว ไม่มีการรับประกันรายได้. " +
  "การโอน ถอน แก้บัญชีรับเงิน อนุมัติจ่าย และการตั้งค่า ทำในแอป Raanny เท่านั้น (ใช้ app_url). " +
  "Read-only tools acting as the signed-in partner; payouts and settings are done in the app.";

export type McpEnv = { DB: D1Database; APP_URL: string };

const SYSTEM: Actor = { kind: "system", job: "mcp" };
const MAX_BODY = 64 * 1024;
const MAX_FORM = 8 * 1024;
const TOKEN_RE = /^Bearer\s+(\S+)$/i;
const ALLOWED_ORIGINS = ["https://claude.ai", "https://claude.com"];

const issuerOf = (env: McpEnv) => env.APP_URL.replace(/\/+$/, "");
const resourceOf = (env: McpEnv) => `${issuerOf(env)}/mcp`;

/** True for paths this module answers (raanny-api routes /mcp and /.well-known/oauth-* to the Worker for it). */
export function isMcpPath(path: string): boolean {
  return path === "/mcp" || path.startsWith("/.well-known/oauth-") || path.startsWith("/api/oauth/");
}

function originAllowed(origin: string | null): boolean {
  if (!origin) return true; // a server (Claude.ai calls from its backend)
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  return /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/.test(origin);
}

function cors(origin: string | null, open: boolean): Record<string, string> {
  const allow = open ? "*" : origin && originAllowed(origin) ? origin : "";
  if (!allow) return {};
  return {
    "access-control-allow-origin": allow,
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "authorization, content-type, mcp-protocol-version, mcp-session-id, last-event-id",
    "access-control-expose-headers": "www-authenticate, mcp-session-id, mcp-protocol-version",
    "access-control-max-age": "600",
    ...(open ? {} : { vary: "origin" }),
  };
}

const json = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });

/** RFC 9728. */
export function protectedResourceMetadata(env: McpEnv) {
  return {
    resource: resourceOf(env),
    authorization_servers: [issuerOf(env)],
    scopes_supported: [MCP_SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "Raanny",
    resource_documentation: `${issuerOf(env)}/app/profile#ai`,
  };
}

/** RFC 8414. */
export function authorizationServerMetadata(env: McpEnv) {
  const i = issuerOf(env);
  return {
    issuer: i,
    authorization_endpoint: `${i}/oauth/authorize`,
    token_endpoint: `${i}/api/oauth/token`,
    registration_endpoint: `${i}/api/oauth/register`,
    revocation_endpoint: `${i}/api/oauth/revoke`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [MCP_SCOPE],
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${i}/app/profile#ai`,
  };
}

/** The WWW-Authenticate of a 401 (RFC 6750 + RFC 9728 §5.1). ASCII only (a header is ISO-8859-1). */
export function wwwAuthenticate(env: McpEnv, error?: "invalid_token", description?: string): string {
  const parts = [`resource_metadata="${issuerOf(env)}/.well-known/oauth-protected-resource"`, `scope="${MCP_SCOPE}"`];
  if (error) parts.push(`error="${error}"`);
  const ascii = description?.replace(/[^\x20-\x7e]/g, "").replace(/["\\]/g, "").trim();
  if (ascii) parts.push(`error_description="${ascii}"`);
  return `Bearer ${parts.join(", ")}`;
}

/** Body of a token or revocation request: form (RFC 6749) or JSON. */
async function formOf(request: Request): Promise<Record<string, string>> {
  const type = (request.headers.get("content-type") ?? "").toLowerCase();
  const text = await request.text();
  if (text.length > MAX_FORM) return {};
  if (type.includes("application/json")) {
    try {
      const o = JSON.parse(text) as unknown;
      if (!o || typeof o !== "object" || Array.isArray(o)) return {};
      return Object.fromEntries(Object.entries(o as Record<string, unknown>).filter(([, v]) => typeof v === "string")) as Record<string, string>;
    } catch {
      return {};
    }
  }
  return Object.fromEntries(new URLSearchParams(text));
}

/** A public client may still send its id as HTTP Basic (there is no secret to check). */
function basicClientId(request: Request): string | undefined {
  const h = request.headers.get("authorization") ?? "";
  if (!/^basic /i.test(h)) return undefined;
  try {
    return decodeURIComponent(atob(h.slice(6).trim()).split(":")[0] ?? "") || undefined;
  } catch {
    return undefined;
  }
}

const TOKEN_FIELDS = ["grant_type", "code", "redirect_uri", "client_id", "code_verifier", "refresh_token", "resource"] as const;

export async function handleMcpRoutes(request: Request, env: McpEnv, now: number = Date.now()): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const origin = request.headers.get("origin");
  const isMcp = path === "/mcp";
  // discovery, registration and tokens carry no ambient credential: open to any origin · /mcp only to allowed ones
  const corsHeaders = cors(origin, !isMcp);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });

  try {
    if (request.method === "GET" && (path === "/.well-known/oauth-protected-resource" || path === "/.well-known/oauth-protected-resource/mcp")) {
      return json(protectedResourceMetadata(env), 200, { ...corsHeaders, "cache-control": "public, max-age=300" });
    }
    if (request.method === "GET" && (path === "/.well-known/oauth-authorization-server" || path.startsWith("/.well-known/oauth-authorization-server/"))) {
      return json(authorizationServerMetadata(env), 200, { ...corsHeaders, "cache-control": "public, max-age=300" });
    }
    if (path === "/api/oauth/register" || path === "/api/oauth/token" || path === "/api/oauth/revoke") {
      if (request.method !== "POST") return json({ error: "invalid_request" }, 405, { allow: "POST", ...corsHeaders });
      if (path === "/api/oauth/register") {
        let meta: unknown;
        try {
          const text = await request.text();
          if (text.length > MAX_FORM) return json({ error: "invalid_client_metadata", error_description: "too large" }, 400, corsHeaders);
          meta = JSON.parse(text);
        } catch {
          return json({ error: "invalid_client_metadata", error_description: "JSON body required" }, 400, corsHeaders);
        }
        if (!meta || typeof meta !== "object" || Array.isArray(meta)) return json({ error: "invalid_client_metadata", error_description: "JSON object required" }, 400, corsHeaders);
        const out = await mcpRegisterClient(env.DB, SYSTEM, meta as Record<string, unknown>, now);
        if ("error" in out) return json(out, out.error === "temporarily_unavailable" ? 503 : 400, corsHeaders);
        return json(out, 201, corsHeaders);
      }
      if (path === "/api/oauth/token") {
        const form = await formOf(request);
        const p: Record<string, string> = {};
        for (const k of TOKEN_FIELDS) if (form[k] !== undefined) p[k] = form[k];
        const basic = basicClientId(request);
        if (!p.client_id && basic) p.client_id = basic;
        if (!p.grant_type) return json({ error: "invalid_request", error_description: "grant_type is required" }, 400, corsHeaders);
        const out = await mcpToken(env.DB, SYSTEM, p, { resource: resourceOf(env) }, now);
        if ("error" in out && typeof out.error === "string") return json(out, out.error === "invalid_client" ? 401 : 400, { ...corsHeaders, pragma: "no-cache" });
        return json(out, 200, { ...corsHeaders, pragma: "no-cache" });
      }
      const form = await formOf(request);
      if (form.token) await mcpRevokeToken(env.DB, SYSTEM, form.token, now);
      return new Response(null, { status: 200, headers: { "cache-control": "no-store", ...corsHeaders } });
    }
    if (isMcp) return await handleMcp(request, env, origin, corsHeaders, now);
    return json({ error: "not_found" }, 404);
  } catch (e) {
    // a temporary failure, never the details (they could carry what was sent)
    console.log(JSON.stringify({ mcp: "error", path, error: e instanceof Error ? e.name : "error" }));
    return json({ error: "server_error", error_description: "Raanny is not reachable right now, try again" }, 502, corsHeaders);
  }
}

type JsonRpcId = string | number | null;
const rpcError = (id: JsonRpcId, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
const rpcResult = (id: JsonRpcId, result: unknown) => ({ jsonrpc: "2.0", id, result });

async function handleMcp(request: Request, env: McpEnv, origin: string | null, corsHeaders: Record<string, string>, now: number): Promise<Response> {
  if (!originAllowed(origin)) return json({ error: "forbidden_origin" }, 403);
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST", ...corsHeaders } });
  const unauthorized = (error?: "invalid_token", description?: string) =>
    json({ error: error ?? "unauthorized", error_description: description ?? "sign in to Raanny first" }, 401, {
      ...corsHeaders,
      "www-authenticate": wwwAuthenticate(env, error, error ? "The access token is expired or revoked" : undefined),
    });
  const bearer = TOKEN_RE.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!bearer) return unauthorized();
  const version = request.headers.get("mcp-protocol-version");
  if (version && !(PROTOCOL_VERSIONS as readonly string[]).includes(version)) {
    return json(rpcError(null, -32600, `unsupported MCP-Protocol-Version ${version}`), 400, corsHeaders);
  }
  if (!(request.headers.get("content-type") ?? "").toLowerCase().includes("application/json")) {
    return json(rpcError(null, -32700, "content-type must be application/json"), 415, corsHeaders);
  }
  const text = await request.text();
  if (text.length > MAX_BODY) return json(rpcError(null, -32600, "request too large"), 413, corsHeaders);
  let msg: unknown;
  try {
    msg = JSON.parse(text);
  } catch {
    return json(rpcError(null, -32700, "parse error"), 400, corsHeaders);
  }
  if (Array.isArray(msg)) return json(rpcError(null, -32600, "batches are not supported: send one message per request"), 400, corsHeaders);
  if (!msg || typeof msg !== "object") return json(rpcError(null, -32600, "invalid request"), 400, corsHeaders);
  const m = msg as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
  const id: JsonRpcId = typeof m.id === "string" || typeof m.id === "number" ? m.id : null;
  if (m.jsonrpc !== "2.0") return json(rpcError(id, -32600, "jsonrpc must be 2.0"), 400, corsHeaders);

  // every message, a notification too: the switch, the token, the grant and the rate
  const gate = await mcpGate(env.DB, SYSTEM, bearer, now);
  const tool = m.method === "tools/call" && m.params && typeof (m.params as { name?: unknown }).name === "string" ? (m.params as { name: string }).name : undefined;
  console.log(JSON.stringify({ mcp: typeof m.method === "string" ? m.method : "message", tool: tool && MCP_TOOL_NAMES.has(tool) ? tool : tool ? "(unknown)" : undefined, gate: gate.ok ? "ok" : gate.error }));
  if (!gate.ok) {
    if (gate.error === "invalid_token") return unauthorized("invalid_token", gate.message);
    if (gate.error === "rate_limited") return json(rpcError(id, -32000, gate.message), 429, { ...corsHeaders, "retry-after": String(gate.retryAfter ?? 60) });
    return json(rpcError(id, -32000, gate.message), 503, { ...corsHeaders, "retry-after": "300" });
  }
  // a notification or a response from the client: accepted, no body
  if (typeof m.method !== "string" || m.id === undefined) return new Response(null, { status: 202, headers: corsHeaders });
  const params = (m.params && typeof m.params === "object" && !Array.isArray(m.params) ? m.params : {}) as Record<string, unknown>;

  switch (m.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const protocolVersion = (PROTOCOL_VERSIONS as readonly string[]).includes(asked) ? asked : PROTOCOL_VERSIONS[0];
      return json(rpcResult(id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "raanny", title: "Raanny (ให้บริการโดย Bisedd)", version: SERVER_VERSION, websiteUrl: issuerOf(env) },
        instructions: INSTRUCTIONS,
      }), 200, corsHeaders);
    }
    case "ping":
      return json(rpcResult(id, {}), 200, corsHeaders);
    case "tools/list":
      return json(rpcResult(id, { tools: MCP_TOOLS }), 200, corsHeaders);
    case "tools/call": {
      const name = typeof params.name === "string" ? params.name.slice(0, 64) : "";
      const args = params.arguments === undefined ? {} : params.arguments;
      if (!name) return json(rpcError(id, -32602, "params.name is required"), 200, corsHeaders);
      if (!args || typeof args !== "object" || Array.isArray(args)) return json(rpcError(id, -32602, "params.arguments must be an object"), 200, corsHeaders);
      const out = await mcpCallTool(env.DB, gate.grant, name, args as Record<string, unknown>, { appUrl: issuerOf(env) }, now);
      if (!out.ok && out.error === "unknown_tool") return json(rpcError(id, -32602, out.message), 200, corsHeaders);
      if (!out.ok) {
        // tool errors are for the AI to read, not protocol errors
        return json(rpcResult(id, { content: [{ type: "text", text: out.message }], isError: true, structuredContent: { error: out.error, message: out.message } }), 200, corsHeaders);
      }
      return json(rpcResult(id, { content: [{ type: "text", text: JSON.stringify(out.result, null, 1) }], structuredContent: out.result, isError: false }), 200, corsHeaders);
    }
    default:
      return json(rpcError(id, -32601, `Method not found: ${m.method}`), 200, corsHeaders);
  }
}
