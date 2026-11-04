import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { actorForSession, getSessionUser, type Actor, type SessionUser } from "@raanny/db";
import { getEnv } from "./env";

// SPEC-D1 FR-R01c / FR-R52: the only cookie Raanny sets. The database decides validity (30 days, renewed on use);
// the cookie itself lives up to 400 days so renewal never needs to re-send it from a page render.
export const SESSION_COOKIE = "__Host-raanny_session";
export const SESSION_COOKIE_MAX_AGE = 400 * 86_400;

export function sessionCookieOptions() {
  return { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/", maxAge: SESSION_COOKIE_MAX_AGE };
}

export type Viewer = { session: SessionUser; actor: Actor };

export async function getViewer(): Promise<Viewer | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const { DB } = await getEnv();
  const session = await getSessionUser(DB, token);
  if (!session) return null;
  return { session, actor: await actorForSession(DB, session) };
}

export async function requireViewer(next = "/app"): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) redirect(`/login?next=${encodeURIComponent(next)}`);
  return viewer;
}
