import { describe, expect, it, vi } from "vitest";
import { SignJWT, exportJWK, generateKeyPair, createLocalJWKSet } from "jose";
import { verifyGoogleIdToken, verifyLineIdToken } from "../src/lib/oauth";
import { biseddSignupUrl } from "../src/lib/bisedd-link";
import { partnerUrl, shareText, shareUrls } from "../src/lib/share";

vi.mock("server-only", () => ({}));

async function googleKeys() {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
  const jwks = createLocalJWKSet({ keys: [jwk] });
  const sign = (claims: Record<string, unknown>, opts: { iss?: string; aud?: string; exp?: string } = {}) =>
    new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuedAt()
      .setIssuer(opts.iss ?? "https://accounts.google.com").setAudience(opts.aud ?? "client-1")
      .setExpirationTime(opts.exp ?? "5m").setSubject("g-123").sign(privateKey);
  return { jwks, sign };
}

describe("SPEC-D1 FR-R01a Google id_token", () => {
  it("accepts a valid token and keeps the email only when Google verified it", async () => {
    const { jwks, sign } = await googleKeys();
    const ok = await sign({ nonce: "n1", email: "A@x.test", email_verified: true, name: "A" });
    expect(await verifyGoogleIdToken(ok, { clientId: "client-1", nonce: "n1", jwks })).toEqual({ sub: "g-123", email: "A@x.test", name: "A" });
    const unverified = await sign({ nonce: "n1", email: "a@x.test", email_verified: false });
    expect((await verifyGoogleIdToken(unverified, { clientId: "client-1", nonce: "n1", jwks })).email).toBeNull();
  });

  it("rejects a wrong nonce, audience, issuer, expired token or another key", async () => {
    const { jwks, sign } = await googleKeys();
    const opts = { clientId: "client-1", nonce: "n1", jwks };
    await expect(verifyGoogleIdToken(await sign({ nonce: "other" }), opts)).rejects.toThrow(/nonce/);
    await expect(verifyGoogleIdToken(await sign({ nonce: "n1" }, { aud: "client-2" }), opts)).rejects.toThrow();
    await expect(verifyGoogleIdToken(await sign({ nonce: "n1" }, { iss: "https://evil.test" }), opts)).rejects.toThrow();
    await expect(verifyGoogleIdToken(await sign({ nonce: "n1" }, { exp: "-1m" }), opts)).rejects.toThrow();
    const other = await googleKeys();
    await expect(verifyGoogleIdToken(await other.sign({ nonce: "n1" }), opts)).rejects.toThrow();
  });
});

describe("SPEC-D1 FR-R01a LINE id_token", () => {
  const reply = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it("posts the token, channel id and nonce to LINE and checks the answer", async () => {
    const fetchFn = reply({ iss: "https://access.line.me", sub: "U1", aud: "ch1", nonce: "n1", name: "ลี" });
    expect(await verifyLineIdToken("tok", { channelId: "ch1", nonce: "n1", fetchFn: fetchFn as unknown as typeof fetch }))
      .toEqual({ sub: "U1", email: null, name: "ลี" });
    const body = String((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body);
    expect(body).toContain("id_token=tok");
    expect(body).toContain("client_id=ch1");
    expect(body).toContain("nonce=n1");
  });

  it("rejects an error reply or a mismatched audience / nonce / issuer", async () => {
    const base = { iss: "https://access.line.me", sub: "U1", aud: "ch1", nonce: "n1" };
    for (const bad of [{ ...base, aud: "x" }, { ...base, nonce: "x" }, { ...base, iss: "x" }, { ...base, sub: "" }]) {
      await expect(verifyLineIdToken("t", { channelId: "ch1", nonce: "n1", fetchFn: reply(bad) as unknown as typeof fetch })).rejects.toThrow();
    }
    await expect(verifyLineIdToken("t", { channelId: "ch1", nonce: "n1", fetchFn: reply({}, 400) as unknown as typeof fetch })).rejects.toThrow(/400/);
  });
});

describe("IC-01 link to Bisedd", () => {
  it("carries the code, click id and utm values in the URL only", () => {
    const url = new URL(biseddSignupUrl({ code: "KRUA", clickId: "c_abc", platform: "tiktok", slug: "ep3" }));
    expect(url.origin + url.pathname).toBe("https://app.bisedd.com/login");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      ref: "KRUA", rclk: "c_abc", utm_source: "raanny", utm_medium: "tiktok", utm_campaign: "ep3",
    });
    const plain = new URL(biseddSignupUrl({ code: "KRUA", clickId: null, platform: null, slug: null }));
    expect(Object.fromEntries(plain.searchParams)).toEqual({ ref: "KRUA", utm_source: "raanny", utm_medium: "direct" });
  });
});

describe("FR-R13/R15 partner links and share text", () => {
  it("builds /p/<code>[/<slug>] and platform share URLs; the text discloses payment and promises no income", () => {
    expect(partnerUrl("https://raanny.bisedd.com/", "KRUA")).toBe("https://raanny.bisedd.com/p/KRUA");
    expect(partnerUrl("https://raanny.bisedd.com", "KRUA", "ep3")).toBe("https://raanny.bisedd.com/p/KRUA/ep3");
    const text = shareText("ครูเอ");
    expect(text).toContain("ได้ค่าตอบแทน");
    expect(text).not.toMatch(/รวย|รายได้|บาท\/เดือน|passive/i);
    const s = shareUrls("https://raanny.bisedd.com/p/KRUA", text);
    expect(new URL(s.line).searchParams.get("url")).toBe("https://raanny.bisedd.com/p/KRUA");
    expect(new URL(s.facebook).hostname).toBe("www.facebook.com");
    expect(new URL(s.x).searchParams.get("text")).toBe(text);
  });
});
