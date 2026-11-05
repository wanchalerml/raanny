import { NextResponse, type NextRequest } from "next/server";
import { Google, Line } from "arctic";
import { consumeOAuthState, createSession, staffRolesForEmail, upsertUser, type Provider } from "@raanny/db";
import { getEnv } from "@/lib/server/env";
import { verifyGoogleIdToken, verifyLineIdToken } from "@/lib/oauth";
import { SESSION_COOKIE, sessionCookieOptions } from "@/lib/server/session";

// SPEC-D1 FR-R01a–f: finish sign-in, create the session, set the one Raanny cookie.
function fail(request: NextRequest, reason: string) {
  const url = new URL("/login", request.nextUrl.origin);
  url.searchParams.set("error", reason);
  return NextResponse.redirect(url, { headers: { "cache-control": "no-store" } });
}

export async function GET(request: NextRequest, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params;
  if (provider !== "google") return new NextResponse("Not found", { status: 404 }); // FR-R01a: Google only (Kelvin 5 Nov 2569)
  const env = await getEnv();
  const code = request.nextUrl.searchParams.get("code");
  const stateParam = request.nextUrl.searchParams.get("state");
  if (!code || !stateParam) return fail(request, "cancelled");
  const state = await consumeOAuthState(env.DB, stateParam, provider as Provider);
  if (!state) return fail(request, "expired");
  const redirectUri = `${env.APP_URL}/auth/${provider}/callback`;
  let identity;
  try {
    if (provider === "google") {
      const google = new Google(env.GOOGLE_CLIENT_ID!, env.GOOGLE_CLIENT_SECRET!, redirectUri);
      const tokens = await google.validateAuthorizationCode(code, state.code_verifier);
      identity = await verifyGoogleIdToken(tokens.idToken(), { clientId: env.GOOGLE_CLIENT_ID!, nonce: state.nonce });
    } else {
      const line = new Line(env.LINE_CHANNEL_ID!, env.LINE_CHANNEL_SECRET!, redirectUri);
      const tokens = await line.validateAuthorizationCode(code, state.code_verifier);
      identity = await verifyLineIdToken(tokens.idToken(), { channelId: env.LINE_CHANNEL_ID!, nonce: state.nonce });
    }
  } catch {
    return fail(request, "provider");
  }
  const userId = await upsertUser(env.DB, { provider: provider as Provider, sub: identity.sub, email: identity.email, displayName: identity.name });
  // FR-R01f: a staff session only for a Google-verified email that is in staff_roles.
  const isStaff = state.session_kind === "staff" && provider === "google" && !!identity.email
    && (await staffRolesForEmail(env.DB, identity.email)).length > 0;
  const kind = isStaff ? "staff" : "partner";
  const { token } = await createSession(env.DB, { userId, kind, method: provider, userAgent: request.headers.get("user-agent") });
  const dest = state.redirect_to ?? (kind === "staff" ? "/admin" : "/app");
  const res = NextResponse.redirect(new URL(dest, request.nextUrl.origin), { headers: { "cache-control": "no-store" } });
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
  return res;
}
