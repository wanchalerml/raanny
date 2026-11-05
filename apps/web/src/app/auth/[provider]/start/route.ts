import { NextResponse, type NextRequest } from "next/server";
import { Google, Line, generateCodeVerifier } from "arctic";
import { createOAuthState, rateLimit, randomToken, sha256Hex, type Provider } from "@raanny/db";
import { getEnv } from "@/lib/server/env";

// SPEC-D1 FR-R01a/e/f: start Google or LINE sign-in. ?staff=1 asks for a staff session (Google only).
export async function GET(request: NextRequest, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params;
  if (provider !== "google") return new NextResponse("Not found", { status: 404 }); // FR-R01a: Google only (Kelvin 5 Nov 2569)
  const env = await getEnv();
  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  if (!(await rateLimit(env.DB, `login:${await sha256Hex(ip)}`, 20, 600_000))) {
    return new NextResponse("ลองใหม่อีกครั้งในอีก 10 นาที", { status: 429 });
  }
  const sessionKind = provider === "google" && request.nextUrl.searchParams.get("staff") === "1" ? "staff" : "partner";
  const codeVerifier = generateCodeVerifier();
  const nonce = randomToken(16);
  const state = await createOAuthState(env.DB, {
    provider: provider as Provider, codeVerifier, nonce, sessionKind, redirectTo: request.nextUrl.searchParams.get("next"),
  });
  const redirectUri = `${env.APP_URL}/auth/${provider}/callback`;
  let url: URL;
  if (provider === "google") {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return new NextResponse("Google sign-in is not configured", { status: 503 });
    url = new Google(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, redirectUri)
      .createAuthorizationURL(state, codeVerifier, ["openid", "email", "profile"]);
  } else {
    if (!env.LINE_CHANNEL_ID || !env.LINE_CHANNEL_SECRET) return new NextResponse("LINE sign-in is not configured", { status: 503 });
    url = new Line(env.LINE_CHANNEL_ID, env.LINE_CHANNEL_SECRET, redirectUri)
      .createAuthorizationURL(state, codeVerifier, ["openid", "profile"]);
  }
  url.searchParams.set("nonce", nonce);
  return NextResponse.redirect(url, { headers: { "cache-control": "no-store" } });
}
