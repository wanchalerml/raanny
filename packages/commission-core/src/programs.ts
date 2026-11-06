// M1 (brand-30): one rule set per program. "tiered" is the daily ladder already in index.ts (Bisedd); "percent" and
// "fixed" are paid per conversion as it happens. Pure functions only: @raanny/db loads the program and calls these.
import { applyRate } from "./index";

/** A payment in stages, e.g. platform-build: 50 % when the deposit is in, 50 % at delivery. bp of the whole. */
export type SplitPart = { stage: string; bp: number };

type Common = {
  /** "first_order" = only the customer's first conversion in this program pays (e.g. a new sponsor) */
  per?: "conversion" | "first_order";
  /** conversion kinds that pay; others are recorded with 0 */
  kinds?: readonly ConversionKind[];
  split?: readonly SplitPart[];
  /** most a partner can earn from this program in one Bangkok month */
  cap_month_satang?: number;
  /** this program's balance waits until it reaches this (no expiry) */
  min_payout_satang?: number;
};

export type ProgramRule =
  | { type: "tiered" }
  | (Common & { type: "percent"; bp: number; cap_satang?: number })
  | (Common & { type: "fixed"; amount_satang?: number; packages?: Readonly<Record<string, number>> });

export type ConversionKind = "lead" | "signup" | "tutorial" | "order";
export const CONVERSION_KINDS: readonly ConversionKind[] = ["lead", "signup", "tutorial", "order"];

const int = (v: unknown, min = 0): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= min;

/** Problems with a rule set, or [] (admins and migrations write these). */
export function ruleProblems(raw: unknown): string[] {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== "object") return ["rule must be an object"];
  const out: string[] = [];
  if (r.type === "tiered") return Object.keys(r).length === 1 ? [] : ["tiered takes no options (the ladder is tier_schedules)"];
  if (r.type !== "percent" && r.type !== "fixed") return [`unknown rule type ${String(r.type)}`];
  if (r.type === "percent" && (!int(r.bp, 1) || (r.bp as number) > 10_000)) out.push("percent: bp 1–10000");
  if (r.type === "percent" && r.cap_satang !== undefined && !int(r.cap_satang, 1)) out.push("percent: cap_satang");
  if (r.type === "fixed") {
    const hasAmount = r.amount_satang !== undefined;
    const pk = r.packages as Record<string, unknown> | undefined;
    if (!hasAmount && !pk) out.push("fixed: amount_satang or packages");
    if (hasAmount && !int(r.amount_satang, 1)) out.push("fixed: amount_satang > 0");
    if (pk !== undefined && (typeof pk !== "object" || !Object.keys(pk).length || Object.values(pk).some((v) => !int(v, 1)))) out.push("fixed: packages {name: satang}");
  }
  if (r.per !== undefined && r.per !== "conversion" && r.per !== "first_order") out.push("per: conversion | first_order");
  if (r.kinds !== undefined && (!Array.isArray(r.kinds) || !r.kinds.length || r.kinds.some((k) => !CONVERSION_KINDS.includes(k)))) out.push("kinds: lead | signup | tutorial | order");
  if (r.split !== undefined) {
    const s = r.split as SplitPart[];
    if (!Array.isArray(s) || !s.length || s.some((p) => typeof p?.stage !== "string" || !p.stage || !int(p.bp, 1))) out.push("split: [{stage, bp}]");
    else if (s.reduce((n, p) => n + p.bp, 0) !== 10_000) out.push("split: bp must add up to 10000");
    else if (new Set(s.map((p) => p.stage)).size !== s.length) out.push("split: stages must differ");
  }
  if (r.cap_month_satang !== undefined && !int(r.cap_month_satang, 1)) out.push("cap_month_satang > 0");
  if (r.min_payout_satang !== undefined && !int(r.min_payout_satang, 1)) out.push("min_payout_satang > 0");
  return out;
}

export function parseRule(json: string): ProgramRule {
  const raw = JSON.parse(json) as unknown;
  const problems = ruleProblems(raw);
  if (problems.length) throw new Error(`bad program rule: ${problems.join("; ")}`);
  return raw as ProgramRule;
}

export type ConversionInput = {
  kind: ConversionKind;
  /** what the customer paid before VAT (0 for a lead or a tutorial) */
  amountSatang: number;
  stage?: string | null;
  package?: string | null;
  /** no earlier conversion of this customer in this program */
  firstForCustomer: boolean;
  /** commission already credited to this partner in this program this Bangkok month */
  earnedThisMonthSatang: number;
};

export type ConversionResult = {
  commissionSatang: number;
  /** why it pays nothing or less than the rule, or null */
  reason: null | "tiered" | "kind" | "not_first" | "stage" | "package" | "capped";
};

/** The commission of one conversion under a per-conversion rule (percent / fixed). Rounded down to the satang. */
export function conversionCommission(rule: ProgramRule, c: ConversionInput): ConversionResult {
  if (rule.type === "tiered") return { commissionSatang: 0, reason: "tiered" };
  if (!int(c.amountSatang)) throw new Error("conversionCommission: amount must be satang >= 0");
  if (rule.kinds && !rule.kinds.includes(c.kind)) return { commissionSatang: 0, reason: "kind" };
  if (rule.per === "first_order" && !c.firstForCustomer) return { commissionSatang: 0, reason: "not_first" };
  let base: number;
  if (rule.type === "percent") {
    base = applyRate(c.amountSatang, rule.bp);
    if (rule.cap_satang !== undefined) base = Math.min(base, rule.cap_satang);
  } else if (rule.packages) {
    const p = c.package ? rule.packages[c.package] : undefined;
    if (p === undefined) return { commissionSatang: 0, reason: "package" };
    base = p;
  } else {
    base = rule.amount_satang ?? 0;
  }
  if (rule.split) {
    const part = rule.split.find((s) => s.stage === c.stage);
    if (!part) return { commissionSatang: 0, reason: "stage" };
    base = applyRate(base, part.bp);
  }
  if (rule.cap_month_satang !== undefined) {
    const room = Math.max(0, rule.cap_month_satang - c.earnedThisMonthSatang);
    if (base > room) return { commissionSatang: room, reason: "capped" };
  }
  return { commissionSatang: base, reason: null };
}

/** The landing address of a program with the partner's code, click id and campaign filled in (encoded). */
export function landingUrl(template: string, v: { code: string; rclk: string | null; campaign: string | null }): string {
  const enc = (s: string | null) => encodeURIComponent(s ?? "");
  let url = template.replace(/\{code\}/g, enc(v.code)).replace(/\{rclk\}/g, enc(v.rclk)).replace(/\{campaign\}/g, enc(v.campaign));
  if (!template.includes("{code}")) url += `${url.includes("?") ? "&" : "?"}ref=${enc(v.code)}`;
  if (!template.includes("{rclk}") && v.rclk) url += `&rclk=${enc(v.rclk)}`;
  // a placeholder with no value (no click id for a bot, no campaign on the main page) leaves no empty parameter
  return url.replace(/([?&])(rclk|campaign|utm_campaign)=(?=&|$)/g, "$1").replace(/&&+/g, "&").replace(/\?&/, "?").replace(/[?&]$/, "");
}

/**
 * M2 (FR-R78): the clawback of one refund of a paid conversion, in proportion to the amount refunded.
 * The total clawed back after all refunds is floor(commission × refunded ÷ amount) and never more than the commission,
 * so several partial refunds add up to the same total as one refund of their sum.
 */
export function refundClawback(c: { commissionSatang: number; amountSatang: number; refundedBeforeSatang: number; clawedBeforeSatang: number; refundSatang: number }): number {
  for (const v of Object.values(c)) if (!Number.isSafeInteger(v) || v < 0) throw new Error("refundClawback: satang >= 0 only");
  if (c.commissionSatang === 0) return 0;
  if (c.amountSatang === 0) return Math.max(0, c.commissionSatang - c.clawedBeforeSatang); // a refund of a zero-amount conversion takes it all back
  const refunded = Math.min(c.amountSatang, c.refundedBeforeSatang + c.refundSatang);
  const total = Number((BigInt(c.commissionSatang) * BigInt(refunded)) / BigInt(c.amountSatang));
  return Math.max(0, Math.min(c.commissionSatang, total) - c.clawedBeforeSatang);
}
