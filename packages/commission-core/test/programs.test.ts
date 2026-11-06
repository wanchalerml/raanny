import { describe, expect, it } from "vitest";
import { conversionCommission, landingUrl, parseRule, ruleProblems, type ConversionInput } from "../src";

// M1 (brand-30, FR-R70–R73): rule sets per program. Rates are the plan's Q3 defaults (Kelvin approved 6 Nov 2569).
const base: ConversionInput = { kind: "order", amountSatang: 0, firstForCustomer: true, earnedThisMonthSatang: 0 };

describe("FR-R71 rule sets", () => {
  it("checks a rule before it is stored", () => {
    expect(ruleProblems({ type: "tiered" })).toEqual([]);
    expect(ruleProblems({ type: "tiered", bp: 1 })).toHaveLength(1);
    expect(ruleProblems({ type: "percent", bp: 2000 })).toEqual([]);
    expect(ruleProblems({ type: "percent", bp: 0 })).toEqual(["percent: bp 1–10000"]);
    expect(ruleProblems({ type: "fixed" })).toEqual(["fixed: amount_satang or packages"]);
    expect(ruleProblems({ type: "fixed", amount_satang: 2000, kinds: ["purchase"] })).toEqual(["kinds: lead | signup | tutorial | order"]);
    expect(ruleProblems({ type: "fixed", amount_satang: 1, split: [{ stage: "a", bp: 5000 }] })).toEqual(["split: bp must add up to 10000"]);
    expect(ruleProblems({ type: "bonus" })).toEqual(["unknown rule type bonus"]);
    expect(() => parseRule('{"type":"percent"}')).toThrow(/bad program rule/);
  });

  it("percent: cars-tokens 20 % of the amount before VAT, rounded down", () => {
    const rule = parseRule('{"type":"percent","bp":2000,"min_payout_satang":10000}');
    // t90 ฿349 incl. VAT = 326.17 before VAT → 65.234 → 65.23
    expect(conversionCommission(rule, { ...base, amountSatang: 32_617 })).toEqual({ commissionSatang: 6_523, reason: null });
  });

  it("percent first_order: a sponsor pays only the first time", () => {
    const rule = parseRule('{"type":"percent","bp":1000,"per":"first_order"}');
    expect(conversionCommission(rule, { ...base, amountSatang: 1_000_000 }).commissionSatang).toBe(100_000);
    expect(conversionCommission(rule, { ...base, amountSatang: 1_000_000, firstForCustomer: false })).toEqual({ commissionSatang: 0, reason: "not_first" });
  });

  it("fixed with kinds and a monthly cap: DinoTrak ฿20 per tutorial, at most ฿1,000 a month", () => {
    const rule = parseRule('{"type":"fixed","amount_satang":2000,"kinds":["tutorial"],"cap_month_satang":100000}');
    expect(conversionCommission(rule, { ...base, kind: "tutorial" })).toEqual({ commissionSatang: 2_000, reason: null });
    expect(conversionCommission(rule, { ...base, kind: "signup" })).toEqual({ commissionSatang: 0, reason: "kind" });
    expect(conversionCommission(rule, { ...base, kind: "tutorial", earnedThisMonthSatang: 99_000 })).toEqual({ commissionSatang: 1_000, reason: "capped" });
    expect(conversionCommission(rule, { ...base, kind: "tutorial", earnedThisMonthSatang: 100_000 })).toEqual({ commissionSatang: 0, reason: "capped" });
  });

  it("fixed packages split in two stages: platform-build S ฿3,900 = ฿1,950 at deposit + ฿1,950 at delivery", () => {
    const rule = parseRule('{"type":"fixed","packages":{"S":390000,"M":1490000,"L":4900000},"split":[{"stage":"deposit","bp":5000},{"stage":"delivery","bp":5000}]}');
    expect(conversionCommission(rule, { ...base, package: "S", stage: "deposit" }).commissionSatang).toBe(195_000);
    expect(conversionCommission(rule, { ...base, package: "S", stage: "delivery", firstForCustomer: false }).commissionSatang).toBe(195_000);
    expect(conversionCommission(rule, { ...base, package: "L", stage: "deposit" }).commissionSatang).toBe(2_450_000);
    expect(conversionCommission(rule, { ...base, package: "XL", stage: "deposit" })).toEqual({ commissionSatang: 0, reason: "package" });
    expect(conversionCommission(rule, { ...base, package: "S" })).toEqual({ commissionSatang: 0, reason: "stage" });
  });

  it("tiered (Bisedd) is never paid per conversion — the nightly close does it", () => {
    expect(conversionCommission(parseRule('{"type":"tiered"}'), { ...base, amountSatang: 100_000 })).toEqual({ commissionSatang: 0, reason: "tiered" });
  });
});

describe("FR-R72 program landing address", () => {
  it("fills {code} {rclk} {campaign} encoded, and adds ref/rclk when the template has none", () => {
    expect(landingUrl("https://rrevx.com/owner?ref={code}&rclk={rclk}", { code: "KRUA", rclk: "c_1", campaign: null })).toBe("https://rrevx.com/owner?ref=KRUA&rclk=c_1");
    expect(landingUrl("https://x.test/a?c={campaign}", { code: "KRUA", rclk: "c 1", campaign: "ep 3" })).toBe("https://x.test/a?c=ep%203&ref=KRUA&rclk=c%201");
    expect(landingUrl("https://x.test/", { code: "KRUA", rclk: null, campaign: null })).toBe("https://x.test/?ref=KRUA");
    expect(landingUrl("https://rrevx.com/owner?ref={code}&rclk={rclk}", { code: "KRUA", rclk: null, campaign: null })).toBe("https://rrevx.com/owner?ref=KRUA");
    expect(landingUrl("https://x.test/a?rclk={rclk}&ref={code}&utm_campaign={campaign}", { code: "K1", rclk: null, campaign: null })).toBe("https://x.test/a?ref=K1");
  });
});
