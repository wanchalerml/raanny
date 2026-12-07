import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createLink, createPartner, DbAuthError, MCP_TOOLS, mcpCallTool, mcpConsentClient, mcpConsentProblem, mcpCreateCode, mcpGate, mcpRegisterClient,
  mcpRevokeToken, mcpToken, myMcpGrants, redirectAllowed, redirectRegistered, revokeMyMcpGrant, setSetting, upsertUser, type Actor, type McpGrant,
} from "../src";
import { freshDb } from "./d1";

// #mcp-all-raanny MCP-5 (migration 0012): OAuth 2.1 for the Claude connector and its read-only tools.
const T0 = Date.parse("2026-12-02T03:00:00Z");
const admin: Actor = { kind: "staff", userId: "u-admin", email: "admin@example.test", roles: ["admin"] };
const sys: Actor = { kind: "system", job: "mcp" };
const RESOURCE = "https://raanny.bisedd.com/mcp";
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"; // RFC 7636 appendix B

let db: D1Database;
let dispose: () => Promise<void>;
beforeEach(async () => {
  ({ db, dispose } = await freshDb());
  await setSetting(db, admin, { key: "partner_signup", value: "open" }, T0 - 1000);
});
afterEach(async () => dispose());

type P = Actor & { partnerId: string; code: string; userId: string };
async function partner(sub: string): Promise<P> {
  const userId = await upsertUser(db, { provider: "google", sub, email: `${sub}@example.test`, displayName: sub }, T0);
  const { partnerId, code } = await createPartner(db, { kind: "partner", userId, partnerId: null },
    { type: "individual", displayName: `Partner ${sub}`, adultConfirmed: true, agreementAccepted: true, email: `${sub}@example.test` }, T0);
  return { kind: "partner", userId, partnerId, code };
}
const turnOn = () => setSetting(db, admin, { key: "mcp_enabled", value: true }, T0 - 500);
async function client(): Promise<string> {
  const c = await mcpRegisterClient(db, sys, { client_name: "Claude", redirect_uris: [REDIRECT] }, T0);
  return (c as { client_id: string }).client_id;
}
async function connect(p: P, at = T0): Promise<{ clientId: string; access: string; refresh: string }> {
  const clientId = await client();
  const code = await mcpCreateCode(db, p, { clientId, redirectUri: REDIRECT, codeChallenge: CHALLENGE, codeChallengeMethod: "S256", scope: "read", resource: RESOURCE }, at);
  const t = (await mcpToken(db, sys, { grant_type: "authorization_code", code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: VERIFIER, resource: RESOURCE }, { resource: RESOURCE }, at)) as Record<string, string>;
  return { clientId, access: t.access_token, refresh: t.refresh_token };
}
const grantOf = async (access: string, at = T0): Promise<McpGrant> => {
  const g = await mcpGate(db, sys, access, at);
  if (!g.ok) throw new Error(g.error);
  return g.grant;
};

describe("MCP-5 registration (RFC 7591)", () => {
  it("takes public clients that return to claude.ai / claude.com / a loopback only", async () => {
    expect(redirectAllowed("https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(redirectAllowed("http://localhost:6274/oauth/callback")).toBe(true);
    expect(redirectAllowed("https://evil.example/cb")).toBe(false);
    expect(redirectAllowed("http://claude.ai/cb")).toBe(false);
    expect(redirectAllowed("https://claude.ai.evil.example/cb")).toBe(false);
    expect(await mcpRegisterClient(db, sys, { redirect_uris: ["https://evil.example/cb"] }, T0)).toMatchObject({ error: "invalid_redirect_uri" });
    expect(await mcpRegisterClient(db, sys, { redirect_uris: [REDIRECT], token_endpoint_auth_method: "client_secret_basic" }, T0)).toMatchObject({ error: "invalid_client_metadata" });
    expect(await mcpRegisterClient(db, sys, { client_name: "Claude", redirect_uris: [REDIRECT] }, T0)).toMatchObject({ client_name: "Claude", token_endpoint_auth_method: "none" });
    await expect(mcpRegisterClient(db, admin, { redirect_uris: [REDIRECT] }, T0)).rejects.toBeInstanceOf(DbAuthError);
  });
});

describe("#mcp-raanny-connect-blocked (7 Dec 2569): redirect URIs stay exact", () => {
  it("only a registered URI, exactly", () => {
    expect(redirectRegistered([REDIRECT], REDIRECT)).toBe(true);
    for (const bad of ["https://claude.com/api/mcp/auth_callback", "https://claude.ai/api/mcp/auth_callback?x=1", "https://evil.example/api/mcp/auth_callback"]) {
      expect(redirectRegistered([REDIRECT], bad), bad).toBe(false);
    }
    expect(redirectRegistered(["https://evil.example/cb"], "https://evil.example/cb")).toBe(false);
  });
});

describe("MCP-5 code + PKCE + tokens", () => {
  it("a code is for the registered redirect URI, PKCE S256, one use; a second use revokes the grant", async () => {
    const p = await partner("a");
    const clientId = await client();
    expect(await mcpConsentClient(db, p, { clientId, redirectUri: "https://claude.ai/other" })).toBeNull();
    expect(await mcpConsentProblem(db, p, { clientId, redirectUri: "https://claude.ai/other" })).toEqual({ problem: "redirect_mismatch", asked: "https://claude.ai/other", registered: [REDIRECT] });
    expect(await mcpConsentProblem(db, p, { clientId: "mcpc_nope", redirectUri: REDIRECT })).toEqual({ problem: "unknown_client" });
    expect(await mcpConsentProblem(db, p, { clientId, redirectUri: REDIRECT })).toBeNull();
    await expect(mcpCreateCode(db, p, { clientId, redirectUri: REDIRECT, codeChallenge: CHALLENGE, codeChallengeMethod: "plain" }, T0)).rejects.toThrow(/PKCE/);
    const code = await mcpCreateCode(db, p, { clientId, redirectUri: REDIRECT, codeChallenge: CHALLENGE, codeChallengeMethod: "S256" }, T0);
    const base = { grant_type: "authorization_code", code, client_id: clientId, redirect_uri: REDIRECT };
    expect(await mcpToken(db, sys, { ...base, code_verifier: "x".repeat(43) }, { resource: RESOURCE }, T0)).toMatchObject({ error: "invalid_grant" });
    const ok = (await mcpToken(db, sys, { ...base, code_verifier: VERIFIER }, { resource: RESOURCE }, T0)) as Record<string, string>;
    expect(ok).toMatchObject({ token_type: "Bearer", expires_in: 3600, scope: "read" });
    expect(ok.access_token).toMatch(/^rmcp_at_/);
    // nothing in the database is the token itself
    const stored = await db.prepare(`SELECT token_hash FROM mcp_tokens`).all<{ token_hash: string }>();
    expect(stored.results.every((r) => /^[0-9a-f]{64}$/.test(r.token_hash) && r.token_hash !== ok.access_token)).toBe(true);
    await turnOn();
    expect((await mcpGate(db, sys, ok.access_token, T0)).ok).toBe(true);
    expect(await mcpToken(db, sys, { ...base, code_verifier: VERIFIER }, { resource: RESOURCE }, T0 + 1000)).toMatchObject({ error: "invalid_grant" });
    expect(await mcpGate(db, sys, ok.access_token, T0 + 2000)).toMatchObject({ ok: false, error: "invalid_token" });
    const audit = await db.prepare(`SELECT action, detail FROM audit_log WHERE action LIKE 'mcp.%' ORDER BY id`).all<{ action: string; detail: string }>();
    expect(audit.results.map((r) => r.action)).toEqual(["mcp.grant", "mcp.revoke"]);
    expect(audit.results.every((r) => !r.detail.includes("rmcp_"))).toBe(true);
  });

  it("an expired code, another client or a wrong resource gets nothing", async () => {
    const p = await partner("a");
    const clientId = await client();
    const other = await client();
    const mk = () => mcpCreateCode(db, p, { clientId, redirectUri: REDIRECT, codeChallenge: CHALLENGE, codeChallengeMethod: "S256" }, T0);
    const c1 = await mk();
    expect(await mcpToken(db, sys, { grant_type: "authorization_code", code: c1, client_id: clientId, redirect_uri: REDIRECT, code_verifier: VERIFIER }, { resource: RESOURCE }, T0 + 6 * 60_000))
      .toMatchObject({ error: "invalid_grant" });
    const c2 = await mk();
    expect(await mcpToken(db, sys, { grant_type: "authorization_code", code: c2, client_id: other, redirect_uri: REDIRECT, code_verifier: VERIFIER }, { resource: RESOURCE }, T0))
      .toMatchObject({ error: "invalid_grant" });
    expect(await mcpToken(db, sys, { grant_type: "authorization_code", code: c2, client_id: clientId, redirect_uri: REDIRECT, code_verifier: VERIFIER, resource: "https://evil.example/mcp" }, { resource: RESOURCE }, T0))
      .toMatchObject({ error: "invalid_target" });
  });

  it("refresh rotates; the old access stops at once; a rotated refresh used again after 30 s revokes the grant", async () => {
    await turnOn();
    const p = await partner("a");
    const { access, refresh } = await connect(p);
    const r1 = (await mcpToken(db, sys, { grant_type: "refresh_token", refresh_token: refresh }, { resource: RESOURCE }, T0 + 60_000)) as Record<string, string>;
    expect(r1.access_token).toMatch(/^rmcp_at_/);
    expect(await mcpGate(db, sys, access, T0 + 61_000)).toMatchObject({ ok: false, error: "invalid_token" });
    expect((await mcpGate(db, sys, r1.access_token, T0 + 61_000)).ok).toBe(true);
    // the same client racing itself within 30 s: refused, the grant lives
    expect(await mcpToken(db, sys, { grant_type: "refresh_token", refresh_token: refresh }, { resource: RESOURCE }, T0 + 70_000)).toMatchObject({ error: "invalid_grant" });
    expect((await mcpGate(db, sys, r1.access_token, T0 + 71_000)).ok).toBe(true);
    // a stolen old refresh token later: the whole grant ends
    expect(await mcpToken(db, sys, { grant_type: "refresh_token", refresh_token: refresh }, { resource: RESOURCE }, T0 + 200_000)).toMatchObject({ error: "invalid_grant" });
    expect(await mcpGate(db, sys, r1.access_token, T0 + 201_000)).toMatchObject({ ok: false, error: "invalid_token" });
    expect(await mcpToken(db, sys, { grant_type: "refresh_token", refresh_token: r1.refresh_token }, { resource: RESOURCE }, T0 + 202_000)).toMatchObject({ error: "invalid_grant" });
  });

  it("an access token lives 1 hour; RFC 7009 revoke and the partner's own revoke end it on the next request", async () => {
    await turnOn();
    const p = await partner("a");
    const a = await connect(p);
    expect(await mcpGate(db, sys, a.access, T0 + 3_600_001)).toMatchObject({ ok: false, error: "invalid_token" });
    await mcpRevokeToken(db, sys, a.refresh, T0 + 10);
    expect(await mcpGate(db, sys, a.access, T0 + 20)).toMatchObject({ ok: false, error: "invalid_token" });
    const b = await connect(p, T0 + 100);
    const mine = await myMcpGrants(db, p, T0 + 200);
    expect(mine.map((g) => g.client_name)).toEqual(["Claude"]);
    expect(await revokeMyMcpGrant(db, p, mine[0].id, T0 + 300)).toBe(true);
    expect(await mcpGate(db, sys, b.access, T0 + 400)).toMatchObject({ ok: false, error: "invalid_token" });
    expect(await myMcpGrants(db, p, T0 + 500)).toEqual([]);
  });
});

describe("MCP-5 gate: switch, partner status, rate", () => {
  it("is off until an admin turns mcp_enabled on (migration starts it off)", async () => {
    const p = await partner("a");
    const { access } = await connect(p);
    expect(await mcpGate(db, sys, access, T0)).toMatchObject({ ok: false, error: "disabled" });
    await turnOn();
    expect((await mcpGate(db, sys, access, T0)).ok).toBe(true);
  });

  it("a list of referral codes turns it on for those partners only (KOOL's trial before everyone)", async () => {
    const a = await partner("a");
    const b = await partner("b");
    const ta = (await connect(a)).access;
    const tb = (await connect(b)).access;
    await setSetting(db, admin, { key: "mcp_enabled", value: [a.code.toLowerCase()] }, T0 - 400);
    expect((await mcpGate(db, sys, ta, T0)).ok).toBe(true);
    expect(await mcpGate(db, sys, tb, T0)).toMatchObject({ ok: false, error: "disabled" });
    await setSetting(db, admin, { key: "mcp_enabled", value: [] }, T0 - 300);
    expect(await mcpGate(db, sys, ta, T0)).toMatchObject({ ok: false, error: "disabled" });
  });

  it("a suspended partner's tokens stop working; 61 calls in a minute are limited", async () => {
    await turnOn();
    const p = await partner("a");
    const { access } = await connect(p);
    for (let i = 0; i < 60; i++) expect((await mcpGate(db, sys, access, T0 + i)).ok).toBe(true);
    expect(await mcpGate(db, sys, access, T0 + 100)).toMatchObject({ ok: false, error: "rate_limited" });
    expect((await mcpGate(db, sys, access, T0 + 61_000)).ok).toBe(true);
    await db.prepare(`UPDATE partners SET status = 'suspended' WHERE id = ?`).bind(p.partnerId).run();
    expect(await mcpGate(db, sys, access, T0 + 62_000)).toMatchObject({ ok: false, error: "invalid_token" });
  });
});

describe("MCP-5 tools read only the partner of the grant", () => {
  it("partner A's grant sees A's links and numbers, never B's; B cannot revoke A's grant", async () => {
    await turnOn();
    const a = await partner("a");
    const b = await partner("b");
    await createLink(db, a, { slug: "a-clip", platform: "tiktok", label: "A clip" }, T0);
    await createLink(db, b, { slug: "b-clip", platform: "youtube", label: "B clip" }, T0);
    const ca = await connect(a);
    const ga = await grantOf(ca.access);
    const links = await mcpCallTool(db, ga, "my_links", {}, { appUrl: "https://raanny.bisedd.com" }, T0);
    expect(links.ok).toBe(true);
    const r = (links as unknown as { result: { links: { slug: string; url: string }[]; main_link: string } }).result;
    expect(r.links.map((l) => l.slug)).toEqual(["a-clip"]);
    expect(r.links[0].url).toBe(`https://raanny.bisedd.com/p/${a.code}/a-clip`);
    expect(JSON.stringify(r)).not.toContain(b.code);
    for (const t of MCP_TOOLS) {
      const out = await mcpCallTool(db, ga, t.name, {}, { appUrl: "https://raanny.bisedd.com" }, T0);
      expect(out.ok, t.name).toBe(true);
      expect(JSON.stringify(out)).not.toContain("b-clip");
      expect(JSON.stringify(out)).not.toContain(b.partnerId);
    }
    const grant = (await myMcpGrants(db, a, T0))[0];
    expect(await revokeMyMcpGrant(db, b, grant.id, T0)).toBe(false);
    expect((await mcpGate(db, sys, ca.access, T0 + 1)).ok).toBe(true);
    await expect(revokeMyMcpGrant(db, admin, grant.id, T0)).rejects.toBeInstanceOf(DbAuthError);
  });

  it("no money path: an unknown or write tool is refused and pointed to the app; every call is audited without arguments", async () => {
    await turnOn();
    const a = await partner("a");
    const ga = await grantOf((await connect(a)).access);
    for (const name of ["request_payout", "withdraw", "update_bank_account", "approve_batch"]) {
      expect(await mcpCallTool(db, ga, name, { amount: 999999 }, { appUrl: "https://raanny.bisedd.com" }, T0)).toMatchObject({ ok: false, error: "unknown_tool" });
    }
    expect(MCP_TOOLS.every((t) => t.annotations.readOnlyHint && !t.annotations.destructiveHint)).toBe(true);
    expect(await mcpCallTool(db, ga, "my_stats", { from: "2026-01-01", to: "2026-12-01" }, { appUrl: "https://x" }, T0)).toMatchObject({ ok: false, error: "invalid_arguments" });
    const ok = await mcpCallTool(db, ga, "my_stats", { from: "2026-11-01", to: "2026-11-30" }, { appUrl: "https://x" }, T0);
    expect(ok).toMatchObject({ ok: true, result: { from: "2026-11-01", to: "2026-11-30", totals: { clicks: 0 } } });
    const calls = await db.prepare(`SELECT actor_kind, actor_id, detail FROM audit_log WHERE action = 'mcp.call' ORDER BY id`).all<{ actor_kind: string; actor_id: string; detail: string }>();
    expect(calls.results).toHaveLength(6);
    expect(calls.results.every((c) => c.actor_kind === "partner" && c.actor_id === a.userId && !c.detail.includes("999999") && !c.detail.includes("2026-11"))).toBe(true);
    expect(JSON.parse(calls.results[0].detail)).toEqual({ tool: "(unknown)", ok: false, error: "unknown_tool" });
  });
});
