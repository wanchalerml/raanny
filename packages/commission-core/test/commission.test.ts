import { describe, expect, it } from "vitest";
import {
  addDays, applyRate, clawbackFor, closeDay, FIRST_SCHEDULE, holdReason, lastCloseDate, rateFor, scheduleProblems,
  type PoolSale,
} from "../src";

const S = 39_000; // แพ็ก S 390 บาท ก่อน VAT
const M = 99_000;
const L = 249_000;
const XL = 699_000;
const sale = (id: string, saleDate: string, amountSatang: number): PoolSale => ({ id, saleDate, amountSatang });

/** Runs every close from `from` to `to` like the nightly job, removing paid/expired sales from the pool. */
function simulate(sales: PoolSale[], from: string, to: string) {
  let pool = [...sales];
  const paid: { day: string; pool: number; bp: number; commission: number }[] = [];
  const expired: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const r = closeDay(d, pool.filter((s) => s.saleDate <= d), FIRST_SCHEDULE);
    if (r.commissionSatang > 0) paid.push({ day: d, pool: r.poolSatang, bp: r.rateBp, commission: r.commissionSatang });
    expired.push(...r.expired);
    pool = pool.filter((s) => !r.commissioned.includes(s.id) && !r.expired.includes(s.id));
  }
  return { paid, expired, left: pool.map((s) => s.id) };
}

describe("SPEC examples (FR-R23–R26) — the first unit tests the spec asks for", () => {
  it("ยกยอดแล้วถึง: 1 พ.ย. S + 2 พ.ย. S + 3 พ.ย. M → 3 พ.ย. กอง 1,770 → 5% = 88.50", () => {
    const r = simulate([sale("a", "2026-11-01", S), sale("b", "2026-11-02", S), sale("c", "2026-11-03", M)], "2026-11-01", "2026-11-04");
    expect(r.paid).toEqual([{ day: "2026-11-03", pool: 177_000, bp: 500, commission: 8_850 }]);
    expect(r.left).toEqual([]);
  });

  it("ยอดเก่าหมดอายุ: 1 พ.ย. S หมดหลังปิด 30 พ.ย. · 1 ธ.ค. กอง 1,380 → 69.00", () => {
    const r = simulate([sale("a", "2026-11-01", S), sale("b", "2026-11-05", S), sale("c", "2026-12-01", M)], "2026-11-01", "2026-12-01");
    expect(r.expired).toEqual(["a"]);
    expect(r.paid).toEqual([{ day: "2026-12-01", pool: 138_000, bp: 500, commission: 6_900 }]);
    // the 1 Nov sale is still in the pool on its 30th close (30 Nov) and gone after it
    expect(closeDay("2026-11-30", [sale("a", "2026-11-01", S)], FIRST_SCHEDULE).expired).toEqual(["a"]);
    expect(closeDay("2026-11-29", [sale("a", "2026-11-01", S)], FIRST_SCHEDULE).carried).toEqual(["a"]);
    expect(lastCloseDate("2026-11-01", FIRST_SCHEDULE)).toBe("2026-11-30");
  });

  it("ซื้อส่วนตัว + ลูกค้า วันเดียว: XL 6,990 + L 2,490 = 9,480 → 20% = 1,896.00", () => {
    const r = closeDay("2026-11-10", [sale("self", "2026-11-10", XL), sale("cust", "2026-11-10", L)], FIRST_SCHEDULE);
    expect(r).toMatchObject({ poolSatang: 948_000, rateBp: 2_000, commissionSatang: 189_600, commissioned: ["self", "cust"] });
  });

  it("หน้าผาของคิดทั้งยอด: 9,999 → 1,999.80 · 10,000 → 2,500.00", () => {
    expect(closeDay("2026-11-10", [sale("a", "2026-11-10", 999_900)], FIRST_SCHEDULE).commissionSatang).toBe(199_980);
    expect(closeDay("2026-11-10", [sale("a", "2026-11-10", 1_000_000)], FIRST_SCHEDULE).commissionSatang).toBe(250_000);
  });

  it("ปัดลง: 1,000.01 → 50.0005 → 50.00", () => {
    expect(closeDay("2026-11-10", [sale("a", "2026-11-10", 100_001)], FIRST_SCHEDULE).commissionSatang).toBe(5_000);
  });

  it("คืนเงินหลังคิดค่าคอม: คืน L 2,490 จากรอบ 20% → หักคืน 498.00", () => {
    expect(clawbackFor(L, 2_000)).toBe(49_800);
  });
});

describe("rules around the examples", () => {
  it("every band edge and below the minimum", () => {
    expect([99_999, 100_000, 249_999, 250_000, 499_999, 500_000, 749_999, 750_000, 999_999, 1_000_000, 50_000_000].map((p) => rateFor(p, FIRST_SCHEDULE)))
      .toEqual([0, 500, 500, 1_000, 1_000, 1_500, 1_500, 2_000, 2_000, 2_500, 2_500]);
    const r = closeDay("2026-11-10", [sale("a", "2026-11-10", 99_999)], FIRST_SCHEDULE);
    expect(r).toMatchObject({ poolSatang: 99_999, commissionSatang: 0, carried: ["a"], expired: [] });
  });

  it("refunds already taken off a pooled sale lower the pool (FR-R26)", () => {
    const r = closeDay("2026-11-10", [sale("a", "2026-11-10", M - 50_000), sale("b", "2026-11-09", 0)], FIRST_SCHEDULE);
    expect(r).toMatchObject({ poolSatang: 49_000, commissionSatang: 0, carried: ["a", "b"] });
  });

  it("a missed close: sales older than the window expire without counting; later sales wait", () => {
    const r = closeDay("2026-12-15", [sale("old", "2026-11-01", 5_000_000), sale("new", "2026-12-15", M), sale("next", "2026-12-16", M)], FIRST_SCHEDULE);
    expect(r).toMatchObject({ poolSatang: M, commissioned: [], expired: ["old"], carried: ["new"], notYet: ["next"] });
  });

  it("closing again gives the same result (FR-R29)", () => {
    const sales = [sale("a", "2026-11-01", S), sale("b", "2026-11-03", M)];
    expect(closeDay("2026-11-03", sales, FIRST_SCHEDULE)).toEqual(closeDay("2026-11-03", sales, FIRST_SCHEDULE));
  });

  it("rounds down in exact integer maths even for very large pools", () => {
    expect(applyRate(9_007_199_254_740_991, 2_500)).toBe(2_251_799_813_685_247);
    expect(applyRate(1, 2_500)).toBe(0);
    expect(() => applyRate(1.5, 500)).toThrow();
  });

  it("FR-R27 holds: large pool, first commission, open dispute", () => {
    const base = { poolSatang: 1_000_000, previousPoolsSatang: [] as number[], lookbackDays: 30, minSatang: 1_000_000, multiple: 5, firstCommission: false, disputeOpen: false };
    expect(holdReason(base)).toBe("large");
    // average of 30 days: 6 pools of 200,000 → 40,000/day → 5× = 200,000 ≤ 1,000,000 → still large
    expect(holdReason({ ...base, previousPoolsSatang: Array(6).fill(200_000) })).toBe("large");
    // a partner who regularly sells this much is not held: 30 × 300,000 → avg 300,000 → 5× = 1,500,000 > pool
    expect(holdReason({ ...base, previousPoolsSatang: Array(30).fill(300_000) })).toBeNull();
    expect(holdReason({ ...base, poolSatang: 999_999 })).toBeNull();
    expect(holdReason({ ...base, poolSatang: 100_000, firstCommission: true, disputeOpen: true })).toBe("first,dispute");
  });

  it("brand-24 a partner younger than 7 days is held at the minimum alone", () => {
    const base = { poolSatang: 1_000_000, previousPoolsSatang: [9_000_000], lookbackDays: 30, minSatang: 1_000_000, multiple: 5, firstCommission: false, disputeOpen: false };
    expect(holdReason(base)).toBeNull();
    expect(holdReason({ ...base, newPartner: true })).toBe("large");
    expect(holdReason({ ...base, newPartner: true, poolSatang: 999_999 })).toBeNull();
  });

  it("validates schedules an admin enters (FR-R25)", () => {
    expect(scheduleProblems(FIRST_SCHEDULE)).toEqual([]);
    expect(scheduleProblems({ tiers: [[100_000, 500], [50_000, 1_000]], minSatang: 100_000, carryDays: 30 })).toContain("ช่วงต้องเรียงจากน้อยไปมากและไม่ซ้ำ");
    expect(scheduleProblems({ tiers: [[100_000, 900], [200_000, 500]], minSatang: 100_000, carryDays: 30 })).toContain("อัตราต้องไม่ลดลงเมื่อยอดสูงขึ้น");
    expect(scheduleProblems({ tiers: [[100_000, 20_000]], minSatang: 1, carryDays: 0 }).length).toBe(3);
  });
});
