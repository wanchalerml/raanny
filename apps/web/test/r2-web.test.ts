import { describe, expect, it } from "vitest";
import type { FunnelRow } from "@raanny/db";
import { baht, groupStats, pickRange, statsCsv, totalStats, type LinkInfo } from "../src/lib/stats";

const links = new Map<string, LinkInfo>([
  ["l1", { id: "l1", slug: "ep3", platform: "tiktok" }],
  ["l2", { id: "l2", slug: "ep4", platform: "tiktok" }],
  ["l3", { id: "l3", slug: "=cmd", platform: "youtube" }],
]);
const row = (day: string, key: string, o: Partial<FunnelRow> = {}): FunnelRow =>
  ({ day, key, clicks: 0, unique_clicks: 0, signups: 0, first_purchases: 0, sales_satang: 0, refunds_satang: 0, commission_satang: 0, ...o });
const rows = [
  row("2026-11-10", "l1", { clicks: 5, unique_clicks: 4, signups: 1, first_purchases: 1, sales_satang: 99_000 }),
  row("2026-11-10", "l2", { clicks: 2, unique_clicks: 2 }),
  row("2026-11-11", "l1", { clicks: 1, unique_clicks: 1, refunds_satang: 9_000 }),
  row("2026-11-11", "#code", { signups: 1, sales_satang: 39_000 }),
  row("2026-11-11", "#self", { signups: 1, sales_satang: 699_000 }),
  row("2026-11-11", "", { clicks: 3, unique_clicks: 3 }),
];

describe("FR-R40 statistics views", () => {
  it("groups by link, platform and day; typed code and own purchases stay separate rows (FR-R41, FR-R20)", () => {
    expect(groupStats(rows, "link", links).map((l) => [l.label, l.clicks, l.sales_satang, l.refunds_satang])).toEqual([
      ["ep3 · TikTok", 6, 99_000, 9_000], ["หน้าแนะนำหลัก", 3, 0, 0], ["ep4 · TikTok", 2, 0, 0],
      ["รหัสพูด/พิมพ์เอง", 0, 39_000, 0], ["ซื้อส่วนตัว", 0, 699_000, 0],
    ]);
    expect(groupStats(rows, "platform", links).map((l) => [l.label, l.clicks])).toEqual([
      ["TikTok", 8], ["หน้าแนะนำหลัก", 3], ["รหัสพูด/พิมพ์เอง", 0], ["ซื้อส่วนตัว", 0],
    ]);
    expect(groupStats(rows, "day", links).map((l) => [l.label, l.signups])).toEqual([["2026-11-10", 1], ["2026-11-11", 2]]);
    expect(totalStats(groupStats(rows, "day", links))).toMatchObject({ clicks: 11, signups: 3, sales_satang: 837_000 });
  });

  it("formats satang without floating point", () => {
    expect(baht(0)).toBe("0.00");
    expect(baht(123_456_789)).toBe("1,234,567.89");
    expect(baht(-50)).toBe("-0.50");
  });

  it("exports CSV that Excel reads as UTF-8 and cannot run as a formula", () => {
    const csv = statsCsv([row("2026-11-10", "l3", { clicks: 1, sales_satang: 1 })], links);
    expect(csv.startsWith("﻿day,source,")).toBe(true);
    expect(csv).toContain("2026-11-10,'=cmd · YouTube,youtube,1,0,0,0,0.01,0.00,0.00");
  });

  it("keeps the date range sane", () => {
    expect(pickRange({}, "2026-11-30")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(pickRange({ from: "2026-12-05", to: "2026-11-30" }, "2026-11-30")).toEqual({ from: "2026-11-30", to: "2026-11-30" });
    expect(pickRange({ from: "2020-01-01", to: "2026-11-30" }, "2026-11-30").from).toBe("2025-10-27");
    expect(pickRange({ from: "x", to: "2026-13-45" }, "2026-11-30")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
  });
});
