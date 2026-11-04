import { NextResponse, type NextRequest } from "next/server";
import { deleteSession } from "@raanny/db";
import { getEnv } from "@/lib/server/env";
import { SESSION_COOKIE } from "@/lib/server/session";

// SPEC-D1 FR-R01c/d: POST only, same origin only.
export async function POST(request: NextRequest) {
  const env = await getEnv();
  if (request.headers.get("origin") !== new URL(env.APP_URL).origin) return new NextResponse("Forbidden", { status: 403 });
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (token) await deleteSession(env.DB, token);
  const res = NextResponse.redirect(new URL("/", request.nextUrl.origin), { status: 303 });
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 0 });
  return res;
}
