/**
 * #mcp-all-raanny MCP-5: the connector over HTTP. Unit checks of every path, then end to end with the official MCP SDK
 * client (its own OAuth: discovery, DCR, PKCE S256, token, refresh) talking to raanny-api with D1 (Miniflare). The
 * consent page (raanny-web /oauth/authorize) is played by mcpCreateCode as the signed-in partner, with the URL the
 * SDK opened.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { auth, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { createLink, createPartner, mcpCreateCode, setSetting, upsertUser, type Actor } from "@raanny/db";
import { freshDb } from "../../../packages/db/test/d1";
import worker, { type Env } from "../src/index";

const admin: Actor = { kind: "staff", userId: "u-admin", email: "admin@example.test", roles: ["admin"] };
const ORIGIN = "https://raanny.bisedd.com";
const SERVER = `${ORIGIN}/mcp`;
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";

let db: D1Database;
let dispose: () => Promise<void>;
let env: Env;
beforeEach(async () => {
  ({ db, dispose } = await freshDb());
  env = { DB: db, FILES: {} as R2Bucket, APP_URL: ORIGIN };
  await setSetting(db, admin, { key: "partner_signup", value: "open" }, Date.now() - 1000);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await dispose();
});

const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
  const req = input instanceof Request ? input : new Request(input, init);
  return worker.fetch(req, env);
}) as typeof fetch;
const turnOn = () => setSetting(db, admin, { key: "mcp_enabled", value: true }, Date.now() - 500);

async function partner(sub: string): Promise<Actor & { partnerId: string; code: string }> {
  const userId = await upsertUser(db, { provider: "google", sub, email: `${sub}@example.test`, displayName: sub });
  const { partnerId, code } = await createPartner(db, { kind: "partner", userId, partnerId: null },
    { type: "individual", displayName: `Partner ${sub}`, adultConfirmed: true, agreementAccepted: true, email: `${sub}@example.test` });
  return { kind: "partner", userId, partnerId, code };
}

class MemoryProvider implements OAuthClientProvider {
  info?: OAuthClientInformationMixed;
  saved?: OAuthTokens;
  verifier = "";
  authUrl?: URL;
  get redirectUrl() {
    return CALLBACK;
  }
  get clientMetadata(): OAuthClientMetadata {
    return { client_name: "Claude (e2e)", redirect_uris: [CALLBACK], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" };
  }
  clientInformation() { return this.info; }
  saveClientInformation(i: OAuthClientInformationMixed) { this.info = i; }
  tokens() { return this.saved; }
  saveTokens(t: OAuthTokens) { this.saved = t; }
  redirectToAuthorization(u: URL) { this.authUrl = u; }
  saveCodeVerifier(v: string) { this.verifier = v; }
  codeVerifier() { return this.verifier; }
}

describe("MCP-5 discovery and the 401 (RFC 9728 / 8414)", () => {
  it("publishes both metadata documents at the root of raanny.bisedd.com", async () => {
    const pr = await fetchFn(`${ORIGIN}/.well-known/oauth-protected-resource/mcp`);
    expect(await pr.json()).toMatchObject({ resource: SERVER, authorization_servers: [ORIGIN], scopes_supported: ["read"] });
    const as = (await (await fetchFn(`${ORIGIN}/.well-known/oauth-authorization-server`)).json()) as Record<string, unknown>;
    expect(as).toMatchObject({
      issuer: ORIGIN, authorization_endpoint: `${ORIGIN}/oauth/authorize`, token_endpoint: `${ORIGIN}/api/oauth/token`,
      registration_endpoint: `${ORIGIN}/api/oauth/register`, code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"],
      authorization_response_iss_parameter_supported: true,
    });
  });

  it("answers /mcp without a token with 401 + WWW-Authenticate; a browser from another site gets 403; GET is 405", async () => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const r = await fetchFn(SERVER, { method: "POST", headers: { "content-type": "application/json" }, body });
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource", scope="read"`);
    const bad = await fetchFn(SERVER, { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example", authorization: "Bearer x" }, body });
    expect(bad.status).toBe(403);
    expect((await fetchFn(SERVER, { method: "POST", headers: { "content-type": "application/json", origin: "https://claude.ai" }, body })).headers.get("access-control-allow-origin")).toBe("https://claude.ai");
    expect((await fetchFn(SERVER, { headers: { authorization: "Bearer x" } })).status).toBe(405);
    const wrong = () => fetchFn(SERVER, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer rmcp_at_nope" }, body });
    expect((await wrong()).status).toBe(503); // the switch first: off (migration 0012) → 503 for every token
    await turnOn();
    const r2 = await wrong();
    expect(r2.status).toBe(401);
    expect(r2.headers.get("www-authenticate")).toContain(`error="invalid_token"`);
  });

  it("refuses to register a client that does not return to Claude or a loopback", async () => {
    const r = await fetchFn(`${ORIGIN}/api/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: ["https://evil.example/cb"] }) });
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ error: "invalid_redirect_uri" });
  });
});

describe("MCP-5 end to end with the official MCP SDK client", () => {
  it("OAuth (DCR + PKCE + consent + token), initialize, tools/list, every tool, refresh, revoke — and the switch", async () => {
    const a = await partner("a");
    const b = await partner("b");
    await createLink(db, a, { slug: "clip-a", platform: "tiktok", label: "A" });
    await createLink(db, b, { slug: "clip-b", platform: "tiktok", label: "B" });
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((m: unknown) => { logs.push(String(m)); });
    vi.spyOn(console, "error").mockImplementation((m: unknown) => { logs.push(String(m)); });

    // 1. discovery → DCR → PKCE → the consent page opens
    const provider = new MemoryProvider();
    expect(await auth(provider, { serverUrl: SERVER, fetchFn })).toBe("REDIRECT");
    const u = provider.authUrl!;
    expect(`${u.origin}${u.pathname}`).toBe(`${ORIGIN}/oauth/authorize`);
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("resource")).toBe(SERVER);

    // 2. the partner allows (what /oauth/authorize does), then the SDK exchanges the code
    const code = await mcpCreateCode(db, a, {
      clientId: u.searchParams.get("client_id")!, redirectUri: u.searchParams.get("redirect_uri")!,
      codeChallenge: u.searchParams.get("code_challenge")!, codeChallengeMethod: "S256", scope: u.searchParams.get("scope"), resource: u.searchParams.get("resource"),
    });
    expect(await auth(provider, { serverUrl: SERVER, authorizationCode: code, fetchFn })).toBe("AUTHORIZED");
    expect(provider.saved?.access_token).toMatch(/^rmcp_at_/);
    expect(provider.saved?.refresh_token).toMatch(/^rmcp_rt_/);

    // 3. off by default (migration 0012): 503 until an admin turns it on
    const off = new Client({ name: "e2e", version: "1" });
    await expect(off.connect(new StreamableHTTPClientTransport(new URL(SERVER), { authProvider: provider, fetch: fetchFn }))).rejects.toThrow();
    await turnOn();

    // 4. the MCP session
    const client = new Client({ name: "e2e", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(SERVER), { authProvider: provider, fetch: fetchFn }));
    expect(client.getServerVersion()?.name).toBe("raanny");
    expect(client.getInstructions()).toContain("ไม่มีการรับประกันรายได้");
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(["my_links", "my_stats", "my_commissions", "list_programs"]);
    expect(tools.every((t) => t.annotations?.readOnlyHint === true && t.annotations?.destructiveHint === false)).toBe(true);

    const links = (await client.callTool({ name: "my_links", arguments: {} })).structuredContent as { links: { slug: string; url: string }[]; main_link: string };
    expect(links.links.map((l) => l.slug)).toEqual(["clip-a"]);
    expect(links.main_link).toBe(`${ORIGIN}/p/${a.code}`);
    const stats = (await client.callTool({ name: "my_stats", arguments: {} })).structuredContent as { totals: { clicks: number } };
    expect(stats.totals.clicks).toBe(0);
    const money = (await client.callTool({ name: "my_commissions", arguments: {} })).structuredContent as { balance_baht: number; payouts: unknown[] };
    expect(money).toMatchObject({ balance_baht: 0, payouts: [] });
    const programs = (await client.callTool({ name: "list_programs", arguments: {} })).structuredContent as { programs: { id: string }[] };
    expect(programs.programs.map((p) => p.id)).toEqual(["bisedd"]);
    await expect(client.callTool({ name: "request_payout", arguments: { amount_baht: 100 } })).rejects.toThrow(/ทำในแอป|read only/);
    for (const r of [links, stats, money, programs]) expect(JSON.stringify(r)).not.toMatch(/clip-b|partner b/i);

    // 5. refresh (rotation), then revoke (RFC 7009) ends it
    const old = provider.saved!;
    expect(await auth(provider, { serverUrl: SERVER, fetchFn })).toBe("AUTHORIZED");
    expect(provider.saved!.access_token).not.toBe(old.access_token);
    const call = (token: string) => fetchFn(SERVER, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/list" }) });
    expect((await call(old.access_token)).status).toBe(401);
    expect((await call(provider.saved!.access_token)).status).toBe(200);
    expect((await fetchFn(`${ORIGIN}/api/oauth/revoke`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `token=${provider.saved!.refresh_token}` })).status).toBe(200);
    expect((await call(provider.saved!.access_token)).status).toBe(401);

    // 6. the Worker logged method / tool / outcome only — never a token, a code or a result
    expect(logs.length).toBeGreaterThan(5);
    expect(logs.join("\n")).not.toMatch(/rmcp_(at|rt|ac)_|clip-a|code_verifier/);
    const audit = await db.prepare(`SELECT action, detail FROM audit_log WHERE action LIKE 'mcp.%' ORDER BY id`).all<{ action: string; detail: string }>();
    expect(audit.results.map((r) => r.action)).toEqual(["mcp.grant", "mcp.call", "mcp.call", "mcp.call", "mcp.call", "mcp.call", "mcp.revoke"]);
    expect(audit.results.map((r) => r.detail).join("")).not.toMatch(/rmcp_|amount|100/);
  });
});
