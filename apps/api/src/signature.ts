// IC-03 / FR-R53: Bisedd-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, t + "." + raw body)>[,v1=<…>]
// Bisedd sends a second v1 while it changes its secret (signed with the old and the new one), so one secret here
// matches either. Older than 300 seconds (either way) = rejected, so a captured request cannot be replayed later.
export const SIGNATURE_TOLERANCE_S = 300;

const enc = new TextEncoder();

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
  return [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time comparison of two strings (compares SHA-256 digests, so lengths do not leak either). */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [da, db] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  const x = new Uint8Array(da);
  const y = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export function parseSignatureHeader(header: string | null): { t: number; v1: string[] } | null {
  if (!header || header.length > 1000) return null;
  let t: number | null = null;
  const v1: string[] = [];
  for (const part of header.split(",")) {
    const [k, v] = part.trim().split("=", 2);
    if (k === "t" && /^\d{1,12}$/.test(v ?? "")) t = Number(v);
    else if (k === "v1" && /^[0-9a-f]{64}$/.test(v ?? "")) v1.push(v!);
  }
  return t !== null && v1.length > 0 && v1.length <= 4 ? { t, v1 } : null;
}

export type SignatureCheck = "ok" | "malformed" | "expired" | "mismatch";

export async function verifySignature(header: string | null, body: string, secret: string, nowMs: number): Promise<SignatureCheck> {
  const parsed = parseSignatureHeader(header);
  if (!parsed) return "malformed";
  if (Math.abs(nowMs / 1000 - parsed.t) > SIGNATURE_TOLERANCE_S) return "expired";
  const expected = await hmacSha256Hex(secret, `${parsed.t}.${body}`);
  let ok = false;
  for (const v of parsed.v1) if (await safeEqual(v, expected)) ok = true;
  return ok ? "ok" : "mismatch";
}
