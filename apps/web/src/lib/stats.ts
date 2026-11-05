// FR-R40–R42: pure helpers for the statistics pages (grouping, money, CSV). No database access here.
import type { FunnelRow } from "@raanny/db";

export type LinkInfo = { id: string; slug: string; platform: string };
export type StatsView = "link" | "platform" | "day";

export const PLATFORM_TH: Record<string, string> = {
  tiktok: "TikTok", youtube: "YouTube", facebook: "Facebook", instagram: "Instagram", line: "LINE", other: "อื่น ๆ",
};

/** Satang → "1,234.50" (no float maths: integer baht and remainder). */
export function baht(satang: number): string {
  const sign = satang < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(satang));
  const whole = Math.floor(abs / 100).toLocaleString("en-US");
  return `${sign}${whole}.${String(abs % 100).padStart(2, "0")}`;
}

export function keyLabel(key: string, links: Map<string, LinkInfo>): string {
  if (key === "") return "หน้าแนะนำหลัก";
  if (key === "#code") return "รหัสพูด/พิมพ์เอง";
  if (key === "#self") return "ซื้อส่วนตัว";
  const l = links.get(key);
  return l ? `${l.slug} · ${PLATFORM_TH[l.platform] ?? l.platform}` : "ลิงก์ที่ไม่มีแล้ว";
}

export type StatsLine = Omit<FunnelRow, "day" | "key"> & { group: string; label: string };

const ZERO = { clicks: 0, unique_clicks: 0, signups: 0, first_purchases: 0, sales_satang: 0, refunds_satang: 0, commission_satang: 0 };

/** Sums the per-day-per-link rows into one line per link, platform or day. Special rows (#code, #self) stay apart. */
export function groupStats(rows: FunnelRow[], view: StatsView, links: Map<string, LinkInfo>): StatsLine[] {
  const out = new Map<string, StatsLine>();
  for (const r of rows) {
    let group: string;
    let label: string;
    if (view === "day") {
      group = r.day;
      label = r.day;
    } else if (view === "platform" && r.key !== "" && !r.key.startsWith("#")) {
      const p = links.get(r.key)?.platform ?? "other";
      group = `platform:${p}`;
      label = PLATFORM_TH[p] ?? p;
    } else {
      group = r.key;
      label = keyLabel(r.key, links);
    }
    const line = out.get(group) ?? { ...ZERO, group, label };
    line.clicks += r.clicks;
    line.unique_clicks += r.unique_clicks;
    line.signups += r.signups;
    line.first_purchases += r.first_purchases;
    line.sales_satang += r.sales_satang;
    line.refunds_satang += r.refunds_satang;
    line.commission_satang += r.commission_satang;
    out.set(group, line);
  }
  const order = (g: string) => (g === "#self" ? 2 : g === "#code" ? 1 : 0);
  return [...out.values()].sort((a, b) =>
    view === "day" ? a.group.localeCompare(b.group) : order(a.group) - order(b.group) || b.sales_satang - a.sales_satang || b.clicks - a.clicks);
}

export function totalStats(lines: StatsLine[]): Omit<StatsLine, "group" | "label"> {
  return lines.reduce((t, l) => ({
    clicks: t.clicks + l.clicks, unique_clicks: t.unique_clicks + l.unique_clicks, signups: t.signups + l.signups,
    first_purchases: t.first_purchases + l.first_purchases, sales_satang: t.sales_satang + l.sales_satang, refunds_satang: t.refunds_satang + l.refunds_satang,
    commission_satang: t.commission_satang + l.commission_satang,
  }), { ...ZERO });
}

/** A CSV cell that spreadsheets will not run as a formula. */
function cell(v: string | number): string {
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function statsCsv(rows: FunnelRow[], links: Map<string, LinkInfo>): string {
  const head = ["day", "source", "platform", "clicks", "unique_clicks", "signups", "first_purchases", "sales_ex_vat_baht", "refunds_ex_vat_baht", "commission_estimate_baht"];
  const lines = rows.map((r) => [
    r.day, keyLabel(r.key, links), links.get(r.key)?.platform ?? "", r.clicks, r.unique_clicks, r.signups, r.first_purchases,
    (r.sales_satang / 100).toFixed(2), (r.refunds_satang / 100).toFixed(2), (r.commission_satang / 100).toFixed(2),
  ].map(cell).join(","));
  // BOM so Excel opens Thai text as UTF-8
  return "﻿" + [head.join(","), ...lines].join("\r\n") + "\r\n";
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The date range from the query string: default last 30 days, at most 400 days, from ≤ to. */
export function pickRange(params: { from?: string; to?: string }, today: string): { from: string; to: string } {
  const to = params.to && DAY_RE.test(params.to) && !Number.isNaN(Date.parse(params.to)) ? params.to : today;
  const minus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
  let from = params.from && DAY_RE.test(params.from) && !Number.isNaN(Date.parse(params.from)) ? params.from : minus(to, 29);
  if (from > to) from = to;
  if (from < minus(to, 399)) from = minus(to, 399);
  return { from, to };
}
