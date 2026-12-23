import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  actorForSession, archiveLink, canSignUp, classifyUserAgent, consumeOAuthState, createLink, createOAuthState,
  createPartner, createSession, DbAuthError, DbInputError, deleteAllSessions, deleteSession, getSessionUser,
  listMyCodes, listMyLinks, myClickDaily, normalizeCode, normalizeDisplayName, normalizeSlug, normalizeSocials,
  rateLimit, recordClick, refererHost, resolveCode, resolveLink, safeRedirectPath, setPrimaryCode, setSetting,
  updateProfile, upsertUser, type Actor,
} from "../src";
import { freshDb } from "./d1";

const T0 = Date.parse("2026-11-10T03:00:00Z");
const DAY = 86_400_000;
const admin: Actor = { kind: "staff", userId: "u-admin", email: "admin@example.test", roles: ["admin"] };

let db: D1Database;
let dispose: () => Promise<void>;
beforeEach(async () => {
  ({ db, dispose } = await freshDb());
  await setSetting(db, admin, { key: "partner_signup", value: "open" }, T0 - 1000);
});
afterEach(async () => dispose());

async function newPartner(sub: string, name = `Partner ${sub}`): Promise<Actor> {
  const userId = await upsertUser(db, { provider: "google", sub, email: `${sub}@example.test`, displayName: name }, T0);
  const pre: Actor = { kind: "partner", userId, partnerId: null };
  const { partnerId } = await createPartner(db, pre,
    { type: "individual", displayName: name, adultConfirmed: true, agreementAccepted: true, email: `${sub}@example.test` }, T0);
  return { kind: "partner", userId, partnerId };
}

describe("FR-R01a OAuth state", () => {
  it("is single use, expires after 10 minutes and is bound to its provider", async () => {
    const s = await createOAuthState(db, { provider: "google", codeVerifier: "v", nonce: "n", redirectTo: "/app/links", sessionKind: "partner" }, T0);
    expect(await consumeOAuthState(db, s, "line", T0)).toBeNull();
    const s2 = await createOAuthState(db, { provider: "google", codeVerifier: "v", nonce: "n", sessionKind: "partner" }, T0);
    const row = await consumeOAuthState(db, s2, "google", T0 + 1000);
    expect(row).toMatchObject({ code_verifier: "v", nonce: "n", session_kind: "partner" });
    expect(await consumeOAuthState(db, s2, "google", T0 + 2000)).toBeNull();
    const s3 = await createOAuthState(db, { provider: "line", codeVerifier: "v", nonce: "n", sessionKind: "partner" }, T0);
    expect(await consumeOAuthState(db, s3, "line", T0 + 11 * 60_000)).toBeNull();
  });

  it("keeps only same-site redirect paths", () => {
    expect(safeRedirectPath("/app/links")).toBe("/app/links");
    for (const bad of ["https://evil.test", "//evil.test", "/\\evil", "app", null]) expect(safeRedirectPath(bad)).toBeNull();
    // #mcp-raanny-connect-blocked: the consent URL comes back after sign-in (it is longer than 200)
    const consent = "/oauth/authorize?" + new URLSearchParams({ response_type: "code", client_id: "mcpc_" + "a".repeat(20), redirect_uri: "https://claude.ai/api/mcp/auth_callback", code_challenge: "c".repeat(43), code_challenge_method: "S256", state: "s".repeat(43), scope: "read", resource: "https://raanny.bisedd.com/mcp" });
    expect(consent.length).toBeGreaterThan(200);
    expect(safeRedirectPath(consent)).toBe(consent);
    expect(safeRedirectPath("/" + "x".repeat(2000))).toBeNull();
  });
});

describe("FR-R01b/c sessions", () => {
  it("one user per provider account; the token is not stored; 30-day partner sessions renew", async () => {
    const id1 = await upsertUser(db, { provider: "line", sub: "L1", email: null, displayName: "A" }, T0);
    const id2 = await upsertUser(db, { provider: "line", sub: "L1", email: "A@X.test", displayName: "B" }, T0);
    expect(id2).toBe(id1);
    const { token } = await createSession(db, { userId: id1, kind: "partner", method: "line" }, T0);
    const stored = await db.prepare(`SELECT token_hash FROM sessions`).first<{ token_hash: string }>();
    expect(stored?.token_hash).not.toBe(token);
    expect(await getSessionUser(db, token, T0 + DAY)).toMatchObject({ userId: id1, email: "a@x.test", renewedUntil: null });
    const later = await getSessionUser(db, token, T0 + 20 * DAY);
    expect(later?.renewedUntil).toBe(T0 + 50 * DAY);
    expect(await getSessionUser(db, token, T0 + 51 * DAY)).toBeNull();
    expect(await getSessionUser(db, "nope", T0)).toBeNull();
    const events = await db.prepare(`SELECT method FROM sign_in_events`).all<{ method: string }>();
    expect(events.results).toEqual([{ method: "line:partner" }]);
  });

  it("FR-R01f staff sessions last 12 hours; sign out everywhere removes only the caller's sessions", async () => {
    const a = await upsertUser(db, { provider: "google", sub: "G1", email: "a@x.test", displayName: null }, T0);
    const b = await upsertUser(db, { provider: "google", sub: "G2", email: "b@x.test", displayName: null }, T0);
    const s = await createSession(db, { userId: a, kind: "staff", method: "google" }, T0);
    expect(s.expiresAt).toBe(T0 + 12 * 3_600_000);
    await createSession(db, { userId: a, kind: "partner", method: "google" }, T0);
    const sb = await createSession(db, { userId: b, kind: "partner", method: "google" }, T0);
    expect(await deleteAllSessions(db, { kind: "partner", userId: a, partnerId: null })).toBe(2);
    expect(await getSessionUser(db, sb.token, T0)).not.toBeNull();
    await deleteSession(db, sb.token);
    expect(await getSessionUser(db, sb.token, T0)).toBeNull();
  });

  it("a staff session without a staff_roles row is only a partner actor", async () => {
    const id = await upsertUser(db, { provider: "google", sub: "G3", email: "kelvin@x.test", displayName: null }, T0);
    const base = { userId: id, email: "kelvin@x.test", displayName: null, expiresAt: T0 + DAY, renewedUntil: null };
    expect(await actorForSession(db, { ...base, kind: "staff" })).toEqual({ kind: "partner", userId: id, partnerId: null });
    await db.prepare(`INSERT INTO staff_roles (email, role, granted_at) VALUES ('kelvin@x.test', 'admin', 1)`).run();
    expect(await actorForSession(db, { ...base, kind: "staff" })).toMatchObject({ kind: "staff", roles: ["admin"] });
    expect(await actorForSession(db, { ...base, kind: "partner" })).toMatchObject({ kind: "partner" });
  });

  it("FR-R01e rate limit counts per fixed window", async () => {
    for (let i = 0; i < 20; i++) expect(await rateLimit(db, "login:h", 20, 600_000, T0)).toBe(true);
    expect(await rateLimit(db, "login:h", 20, 600_000, T0)).toBe(false);
    expect(await rateLimit(db, "login:other", 20, 600_000, T0)).toBe(true);
    expect(await rateLimit(db, "login:h", 20, 600_000, T0 + 600_000)).toBe(true);
  });
});

describe("FR-R02–R04 onboarding and profile", () => {
  it("partner_signup gates who may sign up", async () => {
    const id = await upsertUser(db, { provider: "google", sub: "G9", email: "s@x.test", displayName: null }, T0);
    const actor: Actor = { kind: "partner", userId: id, partnerId: null };
    await setSetting(db, admin, { key: "partner_signup", value: "staff_only" }, T0);
    expect(await canSignUp(db, actor, "s@x.test", T0)).toBe(false);
    await db.prepare(`INSERT INTO staff_roles (email, role, granted_at) VALUES ('s@x.test', 'reviewer', 1)`).run();
    expect(await canSignUp(db, actor, "S@X.test", T0)).toBe(true);
    expect(await canSignUp(db, actor, null, T0)).toBe(false);
    await setSetting(db, admin, { key: "partner_signup", value: "closed" }, T0 + 1);
    expect(await canSignUp(db, actor, "s@x.test", T0 + 1)).toBe(false);
    await expect(createPartner(db, actor,
      { type: "individual", displayName: "S", adultConfirmed: true, agreementAccepted: true, email: "s@x.test" }, T0 + 2))
      .rejects.toBeInstanceOf(DbAuthError);
  });

  it("requires agreement, age 20+, a valid type and name; creates one primary code; only once", async () => {
    const id = await upsertUser(db, { provider: "google", sub: "G10", email: "n@x.test", displayName: null }, T0);
    const actor: Actor = { kind: "partner", userId: id, partnerId: null };
    const ok = { type: "individual", displayName: "  ครูบัญชี  ออนไลน์ ", adultConfirmed: true, agreementAccepted: true, email: "n@x.test" };
    await expect(createPartner(db, actor, { ...ok, agreementAccepted: false }, T0)).rejects.toBeInstanceOf(DbInputError);
    await expect(createPartner(db, actor, { ...ok, adultConfirmed: false }, T0)).rejects.toBeInstanceOf(DbInputError);
    await expect(createPartner(db, actor, { ...ok, type: "foreign" }, T0)).rejects.toBeInstanceOf(DbInputError);
    await expect(createPartner(db, actor, { ...ok, displayName: "Bisedd Official" }, T0)).rejects.toBeInstanceOf(DbInputError);
    const { partnerId, code } = await createPartner(db, actor, ok, T0);
    const p = await db.prepare(`SELECT display_name, status FROM partners WHERE id = ?`).bind(partnerId).first();
    expect(p).toEqual({ display_name: "ครูบัญชี ออนไลน์", status: "active" });
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    await expect(createPartner(db, { ...actor, partnerId }, ok, T0)).rejects.toBeInstanceOf(DbInputError);
    await expect(createPartner(db, actor, ok, T0)).rejects.toThrow();
  });

  it("validates display names and social links", () => {
    expect(() => normalizeDisplayName("")).toThrow(DbInputError);
    expect(() => normalizeDisplayName("x".repeat(41))).toThrow(DbInputError);
    expect(() => normalizeDisplayName("<b>hi</b>")).toThrow(DbInputError);
    expect(() => normalizeDisplayName("ร้านนี้ทางการ")).toThrow(DbInputError);
    expect(normalizeSocials({ tiktok: "https://www.tiktok.com/@a", youtube: "" })).toEqual({ tiktok: "https://www.tiktok.com/@a" });
    expect(() => normalizeSocials({ tiktok: "http://www.tiktok.com/@a" })).toThrow(DbInputError);
    expect(() => normalizeSocials({ facebook: "https://evil.test/facebook.com" })).toThrow(DbInputError);
    expect(() => normalizeSocials({ line: "javascript:alert(1)" })).toThrow(DbInputError);
  });

  it("FR-R54e: a partner updates only their own profile", async () => {
    const a = await newPartner("A");
    const b = await newPartner("B");
    await updateProfile(db, a, { displayName: "A2", socials: { youtube: "https://youtu.be/x" } }, T0);
    const rows = await db.prepare(`SELECT display_name FROM partners ORDER BY display_name`).all<{ display_name: string }>();
    expect(rows.results.map((r) => r.display_name)).toEqual(["A2", "Partner B"]);
    expect(b.kind).toBe("partner");
    await expect(updateProfile(db, { kind: "partner", userId: "u-x", partnerId: null }, { displayName: "X", socials: {} }))
      .rejects.toBeInstanceOf(DbAuthError);
  });
});

describe("FR-R11/R12 referral codes", () => {
  it("normalizes and blocks brand words", () => {
    expect(normalizeCode(" kruA1 ")).toBe("KRUA1");
    for (const bad of ["abc", "x".repeat(17), "kru-a", "BISEDDX", "myraanny"]) expect(() => normalizeCode(bad)).toThrow(DbInputError);
  });

  it("first change is free, then once per 90 days; old codes keep resolving; taken/reserved codes are refused", async () => {
    const a = await newPartner("A", "ครูเอ");
    const b = await newPartner("B");
    const [generated] = await listMyCodes(db, a);
    expect(await setPrimaryCode(db, a, "kruA", T0)).toBe("KRUA");
    await expect(setPrimaryCode(db, a, "kruA2", T0 + DAY)).rejects.toThrow(/90/);
    expect(await setPrimaryCode(db, a, "kruA2", T0 + 91 * DAY)).toBe("KRUA2");
    await expect(setPrimaryCode(db, b, "KRUA", T0)).rejects.toThrow(/มีคนใช้แล้ว/);
    await expect(setPrimaryCode(db, b, "admin", T0)).rejects.toThrow(/ใช้ไม่ได้/);
    for (const old of [generated.code, "KRUA", "kruA2"]) {
      expect(await resolveCode(db, old)).toEqual({ partnerId: (a as { partnerId: string }).partnerId, displayName: "ครูเอ", primaryCode: "KRUA2", active: true });
    }
    expect((await listMyCodes(db, b)).map((c) => c.code)).not.toContain("KRUA");
    await db.prepare(`UPDATE partners SET status = 'suspended' WHERE id = ?`).bind((a as { partnerId: string }).partnerId).run();
    expect((await resolveCode(db, "KRUA2"))?.active).toBe(false);
    expect(await resolveCode(db, "NOPE99")).toBeNull();
    expect(await resolveCode(db, "<script>")).toBeNull();
  });
});

describe("FR-R13 links", () => {
  it("creates, lists only own, archives only own, still resolves archived", async () => {
    const a = await newPartner("A");
    const b = await newPartner("B");
    expect(normalizeSlug(" EP-3 ")).toBe("ep-3");
    for (const bad of ["-x", "x-", "a b", "", "x".repeat(33)]) expect(() => normalizeSlug(bad)).toThrow(DbInputError);
    const id = await createLink(db, a, { slug: "ep3", platform: "tiktok", label: "คลิป 50 ทวิ" }, T0);
    await expect(createLink(db, a, { slug: "EP3", platform: "tiktok" }, T0)).rejects.toThrow(/มีลิงก์ชื่อนี้แล้ว/);
    await expect(createLink(db, a, { slug: "x", platform: "myspace" }, T0)).rejects.toBeInstanceOf(DbInputError);
    await createLink(db, b, { slug: "ep3", platform: "youtube" }, T0);
    expect((await listMyLinks(db, a)).map((l) => l.id)).toEqual([id]);
    await expect(archiveLink(db, b, id, T0)).rejects.toThrow(/ไม่พบลิงก์/);
    expect(await db.prepare(`SELECT count(*) AS n FROM audit_log WHERE action = 'link.archive'`).first()).toEqual({ n: 0 }); // nothing recorded for a link that is not theirs
    await archiveLink(db, a, id, T0 + 1);
    expect(await listMyLinks(db, a)).toEqual([]);
    expect(await listMyLinks(db, a, { includeArchived: true })).toHaveLength(1);
    expect(await resolveLink(db, (a as { partnerId: string }).partnerId, "EP3")).toEqual({ id, platform: "tiktok", program_id: "bisedd" });
    expect(await resolveLink(db, (a as { partnerId: string }).partnerId, "../x")).toBeNull();
  });
});

describe("FR-R18 clicks", () => {
  it("classifies user agents and keeps only the referer host", () => {
    expect(classifyUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Mobile/15E148")).toBe("mobile");
    expect(classifyUserAgent("Mozilla/5.0 (Windows NT 10.0) Chrome/130")).toBe("desktop");
    expect(classifyUserAgent("facebookexternalhit/1.1")).toBe("bot");
    expect(classifyUserAgent("")).toBe("other");
    expect(refererHost("https://www.tiktok.com/@a/video/1?x=secret")).toBe("www.tiktok.com");
    expect(refererHost("not a url")).toBeNull();
  });

  it("counts unique visitors per Bangkok day and link; bots only bump a counter; partners see only their own", async () => {
    const a = await newPartner("A");
    const b = await newPartner("B");
    const pa = (a as { partnerId: string }).partnerId;
    const pb = (b as { partnerId: string }).partnerId;
    const link = await createLink(db, a, { slug: "ep1", platform: "tiktok" }, T0);
    const base = { partnerId: pa, code: "X", refHost: null, uaClass: "mobile" as const };
    const c1 = await recordClick(db, { ...base, linkId: link, at: T0, visitorHash: "v1" });
    expect(c1).toMatch(/^c_/);
    await recordClick(db, { ...base, linkId: link, at: T0 + 1000, visitorHash: "v1" });
    await recordClick(db, { ...base, linkId: link, at: T0 + 2000, visitorHash: "v2" });
    await recordClick(db, { ...base, linkId: null, at: T0, visitorHash: "v1" });
    expect(await recordClick(db, { ...base, linkId: link, at: T0, visitorHash: "bot", uaClass: "bot" })).toBeNull();
    // 17:00 UTC is a new Bangkok day: v1 is unique again
    await recordClick(db, { ...base, linkId: link, at: Date.parse("2026-11-10T17:00:00Z"), visitorHash: "v1" });
    await recordClick(db, { ...base, partnerId: pb, linkId: null, at: T0, visitorHash: "v9" });
    const daily = await myClickDaily(db, a, "2026-11-10", "2026-11-11");
    expect(daily).toEqual([
      { day: "2026-11-10", link_id: "", clicks: 1, unique_clicks: 1, bot_clicks: 0 },
      { day: "2026-11-10", link_id: link, clicks: 3, unique_clicks: 2, bot_clicks: 1 },
      { day: "2026-11-11", link_id: link, clicks: 1, unique_clicks: 1, bot_clicks: 0 },
    ]);
    expect((await listMyLinks(db, a))[0]).toMatchObject({ clicks: 4, unique_clicks: 3 });
    expect(await myClickDaily(db, b, "2026-11-10", "2026-11-11")).toEqual([
      { day: "2026-11-10", link_id: "", clicks: 1, unique_clicks: 1, bot_clicks: 0 },
    ]);
    const raw = await db.prepare(`SELECT count(*) AS n FROM clicks`).first<{ n: number }>();
    expect(raw?.n).toBe(6);
    await expect(myClickDaily(db, admin, "2026-11-10", "2026-11-11")).rejects.toBeInstanceOf(DbAuthError);
  });
});
