import { describe, expect, it } from "vitest";
import { buildCsp, newNonce, OAUTH_FORM_ACTION, SECURITY_HEADERS } from "../src/lib/csp";

describe("FR-R50 Content-Security-Policy", () => {
  const nonce = "AAAAAAAAAAAAAAAAAAAAAA==";

  it("allows only this origin and the per-request nonce for scripts", () => {
    const csp = buildCsp({ nonce });
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`);
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toMatch(/https?:\/\//);
  });

  it("forbids framing, plugins and other frames", () => {
    const csp = buildCsp({ nonce });
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("frame-src 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("upgrade-insecure-requests");
  });

  it("loosens only for next dev", () => {
    const csp = buildCsp({ nonce, dev: true });
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).not.toContain("upgrade-insecure-requests");
  });

  it("MCP-5: only the OAuth consent page may send a form back to Claude", () => {
    expect(buildCsp({ nonce })).toContain("form-action 'self';");
    const consent = buildCsp({ nonce, formAction: OAUTH_FORM_ACTION });
    expect(consent).toContain("form-action 'self' https://claude.ai https://claude.com http://localhost:* http://127.0.0.1:*;");
    expect(consent).toContain(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`);
  });

  it("rejects a nonce that could break out of the header", () => {
    expect(() => buildCsp({ nonce: "x'; script-src *" })).toThrow();
  });

  it("makes a fresh 128-bit nonce each time", () => {
    const a = newNonce();
    const b = newNonce();
    expect(a).not.toBe(b);
    expect(atob(a)).toHaveLength(16);
    expect(() => buildCsp({ nonce: a })).not.toThrow();
  });

  it("sends the other security headers", () => {
    expect(SECURITY_HEADERS["X-Content-Type-Options"]).toBe("nosniff");
    expect(SECURITY_HEADERS["X-Frame-Options"]).toBe("DENY");
    expect(SECURITY_HEADERS["Strict-Transport-Security"]).toMatch(/max-age=\d+/);
  });
});
