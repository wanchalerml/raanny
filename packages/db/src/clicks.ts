import type { D1Database } from "./d1-types";
import { requirePartner, type Actor } from "./actor";
import { newId } from "./ids";
import { bkkDate } from "./time";

// FR-R18: landing-page views. Bots only bump a counter (1 write); people add a raw row + the daily total (2 writes).
export type UaClass = "mobile" | "desktop" | "bot" | "other";

export function classifyUserAgent(ua: string | null | undefined): UaClass {
  const s = (ua ?? "").toLowerCase();
  if (!s) return "other";
  if (/bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|line-poker|embedly|headless|curl|wget|python|httpclient/.test(s)) {
    return "bot";
  }
  if (/mobile|android|iphone|ipad|ipod/.test(s)) return "mobile";
  if (/mozilla|chrome|safari|firefox|edg/.test(s)) return "desktop";
  return "other";
}

/** Host of the Referer header only (no path, no query: those can carry personal data). */
export function refererHost(referer: string | null | undefined): string | null {
  if (!referer) return null;
  try {
    return new URL(referer).hostname.slice(0, 100) || null;
  } catch {
    return null;
  }
}

export type ClickInput = {
  partnerId: string;
  linkId: string | null;
  code: string;
  at: number;
  refHost: string | null;
  uaClass: UaClass;
  visitorHash: string;
  /** M1: the link's program ('bisedd' for the main page and old links) */
  programId?: string;
};

/** Returns the click id (used as `rclk` in the link to Bisedd, IC-01), or null for bots. */
export async function recordClick(db: D1Database, input: ClickInput): Promise<string | null> {
  const day = bkkDate(input.at);
  const linkKey = input.linkId ?? "";
  if (input.uaClass === "bot") {
    await db
      .prepare(
        `INSERT INTO click_daily (partner_id, link_id, day, bot_clicks) VALUES (?, ?, ?, 1)
         ON CONFLICT (partner_id, link_id, day) DO UPDATE SET bot_clicks = bot_clicks + 1`,
      )
      .bind(input.partnerId, linkKey, day)
      .run();
    return null;
  }
  const seen = await db
    .prepare(`SELECT 1 AS x FROM clicks WHERE visitor_hash = ? AND day = ? AND coalesce(link_id, '') = ? LIMIT 1`)
    .bind(input.visitorHash, day, linkKey)
    .first();
  const unique = seen ? 0 : 1;
  const id = newId("c");
  await db.batch([
    db
      .prepare(
        `INSERT INTO clicks (id, partner_id, link_id, code, at, day, ref_host, ua_class, visitor_hash, is_unique, program_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, input.partnerId, input.linkId, input.code, input.at, day, input.refHost, input.uaClass, input.visitorHash, unique, input.programId ?? "bisedd"),
    db
      .prepare(
        `INSERT INTO click_daily (partner_id, link_id, day, clicks, unique_clicks) VALUES (?, ?, ?, 1, ?)
         ON CONFLICT (partner_id, link_id, day) DO UPDATE SET clicks = clicks + 1, unique_clicks = unique_clicks + excluded.unique_clicks`,
      )
      .bind(input.partnerId, linkKey, day, unique),
  ]);
  return id;
}

export type DailyClicks = { day: string; link_id: string; clicks: number; unique_clicks: number; bot_clicks: number };

/** The caller's daily totals between two Bangkok days (inclusive). */
export async function myClickDaily(db: D1Database, actor: Actor, from: string, to: string): Promise<DailyClicks[]> {
  const partnerId = requirePartner(actor);
  const { results } = await db
    .prepare(
      `SELECT day, link_id, clicks, unique_clicks, bot_clicks FROM click_daily
       WHERE partner_id = ? AND day BETWEEN ? AND ? ORDER BY day, link_id`,
    )
    .bind(partnerId, from, to)
    .all<DailyClicks>();
  return results;
}
