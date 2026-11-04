import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

// SPEC-D1 FR-R01a: verify the id_token we got back from the provider. No provider tokens are stored (FR-R01b).
export type VerifiedIdentity = { sub: string; email: string | null; name: string | null };

const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
let googleJwks: JWTVerifyGetKey | null = null;

export async function verifyGoogleIdToken(
  idToken: string,
  opts: { clientId: string; nonce: string; jwks?: JWTVerifyGetKey },
): Promise<VerifiedIdentity> {
  const keys = opts.jwks ?? (googleJwks ??= createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs")));
  const { payload } = await jwtVerify(idToken, keys, { issuer: GOOGLE_ISSUERS, audience: opts.clientId });
  if (payload.nonce !== opts.nonce) throw new Error("nonce mismatch");
  if (typeof payload.sub !== "string" || !payload.sub) throw new Error("no subject");
  const email = payload.email_verified === true && typeof payload.email === "string" ? payload.email : null;
  return { sub: payload.sub, email, name: typeof payload.name === "string" ? payload.name : null };
}

/** LINE verifies its own id_token (https://api.line.me/oauth2/v2.1/verify) including nonce and audience. */
export async function verifyLineIdToken(
  idToken: string,
  opts: { channelId: string; nonce: string; fetchFn?: typeof fetch },
): Promise<VerifiedIdentity> {
  const res = await (opts.fetchFn ?? fetch)("https://api.line.me/oauth2/v2.1/verify", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ id_token: idToken, client_id: opts.channelId, nonce: opts.nonce }),
  });
  if (!res.ok) throw new Error(`LINE verify ${res.status}`);
  const p = (await res.json()) as { iss?: string; sub?: string; aud?: string; nonce?: string; name?: string; email?: string };
  if (p.iss !== "https://access.line.me" || p.aud !== opts.channelId || p.nonce !== opts.nonce || !p.sub) {
    throw new Error("LINE id_token rejected");
  }
  return { sub: p.sub, email: typeof p.email === "string" ? p.email : null, name: p.name ?? null };
}
