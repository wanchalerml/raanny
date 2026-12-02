// FR-R50, FR-R52: raanny.bisedd.com is same-site with app.bisedd.com, so a script injected here could act against
// Bisedd. Every page gets a strict, nonce-based Content-Security-Policy and no third-party origins.

/** A fresh base64 nonce (128 bits) for one response. */
export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export type CspOptions = {
  nonce: string;
  /** `next dev` needs eval and inline styles for fast refresh; production never gets them. */
  dev?: boolean;
  /** Extra form-action sources (only the OAuth consent page, which sends the person back to Claude). */
  formAction?: readonly string[];
};

/**
 * #mcp-all-raanny (MCP-5): where /oauth/authorize may send the person back to after "อนุญาต" (browsers apply
 * form-action to the redirect after a form post). The same hosts as redirectAllowed() in @raanny/db's mcp.ts.
 */
export const OAUTH_FORM_ACTION = ["https://claude.ai", "https://claude.com", "http://localhost:*", "http://127.0.0.1:*"] as const;

/** The Content-Security-Policy header value for one response. */
export function buildCsp({ nonce, dev = false, formAction = [] }: CspOptions): string {
  if (!/^[A-Za-z0-9+/=]{16,}$/.test(nonce)) throw new Error("invalid CSP nonce");
  const directives: [string, string[]][] = [
    ["default-src", ["'self'"]],
    ["script-src", ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(dev ? ["'unsafe-eval'"] : [])]],
    ["style-src", ["'self'", dev ? "'unsafe-inline'" : `'nonce-${nonce}'`]],
    ["img-src", ["'self'", "data:", "blob:"]],
    ["font-src", ["'self'"]],
    ["connect-src", ["'self'"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["form-action", ["'self'", ...formAction]],
    ["frame-src", ["'none'"]],
    ["frame-ancestors", ["'none'"]],
  ];
  const parts = directives.map(([name, values]) => `${name} ${values.join(" ")}`);
  if (!dev) parts.push("upgrade-insecure-requests");
  return parts.join("; ");
}

/** Headers set on every response besides the CSP. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "X-Frame-Options": "DENY",
};
