import "server-only";
import { headers } from "next/headers";
import { bkkDate, classifyUserAgent, recordClick, refererHost, type D1Database } from "@raanny/db";
import { visitorHash } from "./visitor";

// FR-R18: record one landing-page view. Returns the click id (rclk for IC-01) or null (bot / no salt).
export async function recordLandingView(
  db: D1Database,
  env: { RAANNY_CLICK_SALT?: string; APP_URL: string },
  input: { partnerId: string; linkId: string | null; code: string; programId?: string },
): Promise<string | null> {
  const h = await headers();
  const ua = h.get("user-agent") ?? "";
  const now = Date.now();
  // Production must have a real salt; local dev and tests use a fixed one.
  const salt = env.RAANNY_CLICK_SALT ?? (env.APP_URL.startsWith("https://raanny.") ? null : "dev-only-salt");
  if (!salt) {
    console.error("RAANNY_CLICK_SALT is not set: click not recorded");
    return null;
  }
  return recordClick(db, {
    ...input,
    at: now,
    refHost: refererHost(h.get("referer")),
    uaClass: classifyUserAgent(ua),
    visitorHash: await visitorHash(salt, bkkDate(now), h.get("cf-connecting-ip") ?? "", ua),
  });
}

/** Bangkok days [from, to] for the last `days` days including today. */
export function lastDays(days: number): { from: string; to: string } {
  const now = Date.now();
  return { from: bkkDate(now - (days - 1) * 86_400_000), to: bkkDate(now) };
}
