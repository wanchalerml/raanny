// FR-R21–R29 (docs/SPEC.md "ค่าคอมขั้นบันไดและการยกยอด"): the commission rules, as pure functions.
// This is the only place commission is calculated (CLAUDE.md rule 3); the nightly close in @raanny/db calls it.
// Money is integer satang, rates are basis points (1 bp = 0.01 %), days are 'YYYY-MM-DD' in Asia/Bangkok.

/** [min pool satang, rate bp] ascending, e.g. [[100000, 500], [250000, 1000], …] (FR-R25). */
export type Tier = readonly [minSatang: number, rateBp: number];

export type Schedule = {
  tiers: readonly Tier[];
  /** below this pool nothing is paid and the pool carries over (FR-R24) */
  minSatang: number;
  /** a sale lives this many closes, its own day being close 1 (FR-R24) */
  carryDays: number;
};

/** The first schedule (Kelvin 3 Nov 2569): 1,000 = 5 % · 2,500 = 10 % · 5,000 = 15 % · 7,500 = 20 % · 10,000 = 25 %. */
export const FIRST_SCHEDULE: Schedule = {
  tiers: [[100_000, 500], [250_000, 1_000], [500_000, 1_500], [750_000, 2_000], [1_000_000, 2_500]],
  minSatang: 100_000,
  carryDays: 30,
};

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function addDays(day: string, n: number): string {
  if (!DAY_RE.test(day)) throw new Error(`not a day: ${day}`);
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Problems with a schedule, or [] (admins enter these; FR-R25). */
export function scheduleProblems(s: Schedule): string[] {
  const out: string[] = [];
  if (!s.tiers.length) out.push("ต้องมีอย่างน้อย 1 ช่วง");
  let prevMin = -1;
  let prevBp = -1;
  for (const [min, bp] of s.tiers) {
    if (!Number.isSafeInteger(min) || min <= 0) out.push(`ยอดขั้นต่ำ ${min} ไม่ถูกต้อง`);
    if (!Number.isSafeInteger(bp) || bp <= 0 || bp > 10_000) out.push(`อัตรา ${bp} bp ไม่ถูกต้อง`);
    if (min <= prevMin) out.push("ช่วงต้องเรียงจากน้อยไปมากและไม่ซ้ำ");
    if (bp < prevBp) out.push("อัตราต้องไม่ลดลงเมื่อยอดสูงขึ้น");
    prevMin = min;
    prevBp = bp;
  }
  if (!Number.isSafeInteger(s.minSatang) || s.minSatang <= 0) out.push("ยอดขั้นต่ำที่คิดค่าคอมไม่ถูกต้อง");
  else if (s.tiers.length && s.minSatang < s.tiers[0][0]) out.push("ยอดขั้นต่ำต้องไม่น้อยกว่าช่วงแรก");
  if (!Number.isSafeInteger(s.carryDays) || s.carryDays < 1 || s.carryDays > 365) out.push("จำนวนวันยกยอดต้องอยู่ระหว่าง 1–365");
  return out;
}

/** FR-R23 "ทั้งยอด": the rate of the band the whole pool falls in, 0 below the first band. */
export function rateFor(poolSatang: number, schedule: Schedule): number {
  let bp = 0;
  for (const [min, rate] of schedule.tiers) if (poolSatang >= min) bp = rate;
  return bp;
}

/** amount × bp / 10,000 rounded down to the satang (Q7), in exact integer arithmetic. */
export function applyRate(amountSatang: number, bp: number): number {
  if (!Number.isSafeInteger(amountSatang) || !Number.isSafeInteger(bp)) throw new Error("applyRate: integers only");
  const v = (BigInt(amountSatang) * BigInt(bp)) / 10_000n; // BigInt division truncates toward zero
  return Number(v);
}

export type PoolSale = {
  id: string;
  /** Bangkok day of payment (FR-R21) */
  saleDate: string;
  /** what still counts: paid before VAT after discount, minus refunds so far */
  amountSatang: number;
};

export type CloseResult = {
  closeDate: string;
  poolSatang: number;
  rateBp: number;
  commissionSatang: number;
  /** in the pool and paid on today (FR-R23) */
  commissioned: string[];
  /** reached their last close without the pool reaching the minimum (FR-R24) */
  expired: string[];
  /** stay in the pool for tomorrow */
  carried: string[];
  /** sales of a later day, not part of this close */
  notYet: string[];
};

/**
 * FR-R22–R24: close day D for one partner. `sales` are the partner's sales still in the pool.
 * Pool = sales of D plus carried sales from D−(carryDays−1) on. A pool ≥ minSatang is paid in full at the rate of
 * its band; otherwise it carries, and sales whose last close is D expire. Sales older than the window (a missed
 * close) expire too, without counting.
 */
export function closeDay(closeDate: string, sales: readonly PoolSale[], schedule: Schedule): CloseResult {
  const first = addDays(closeDate, -(schedule.carryDays - 1));
  const inPool = sales.filter((s) => s.saleDate >= first && s.saleDate <= closeDate);
  const tooOld = sales.filter((s) => s.saleDate < first).map((s) => s.id);
  const notYet = sales.filter((s) => s.saleDate > closeDate).map((s) => s.id);
  const pool = inPool.reduce((n, s) => n + Math.max(s.amountSatang, 0), 0);
  const base = { closeDate, poolSatang: pool, notYet };
  if (pool >= schedule.minSatang) {
    const bp = rateFor(pool, schedule);
    return { ...base, rateBp: bp, commissionSatang: applyRate(pool, bp), commissioned: inPool.map((s) => s.id), expired: tooOld, carried: [] };
  }
  return {
    ...base, rateBp: 0, commissionSatang: 0, commissioned: [],
    expired: [...tooOld, ...inPool.filter((s) => s.saleDate === first).map((s) => s.id)],
    carried: inPool.filter((s) => s.saleDate !== first).map((s) => s.id),
  };
}

/** FR-R24: the last day a sale can still be paid on (shown to partners on /app). */
export function lastCloseDate(saleDate: string, schedule: Schedule): string {
  return addDays(saleDate, schedule.carryDays - 1);
}

/** FR-R26: a refund of a sale that was already paid on claws back the refund × the rate of that close. */
export function clawbackFor(refundSatang: number, runRateBp: number): number {
  return applyRate(refundSatang, runRateBp);
}

export type HoldInput = {
  poolSatang: number;
  /** the partner's pools paid in the previous `lookbackDays` days, for the average */
  previousPoolsSatang: readonly number[];
  lookbackDays: number;
  minSatang: number;
  multiple: number;
  firstCommission: boolean;
  disputeOpen: boolean;
  /** brand-24: a partner younger than `new_partner_days` has no average yet — the pool is large at minSatang alone */
  newPartner?: boolean;
};

/**
 * FR-R27: why a paid pool waits for a person before payout, or null. Calculated in full either way.
 * Large = pool ≥ minSatang and ≥ multiple × the average daily pool of the lookback days (days without a pool
 * count as 0). A new partner's pool is large at minSatang alone (brand-24).
 */
export function holdReason(h: HoldInput): string | null {
  const reasons: string[] = [];
  const avg = h.previousPoolsSatang.reduce((n, v) => n + v, 0) / Math.max(h.lookbackDays, 1);
  if (h.poolSatang >= h.minSatang && (h.newPartner || h.poolSatang >= h.multiple * avg)) reasons.push("large");
  if (h.firstCommission) reasons.push("first");
  if (h.disputeOpen) reasons.push("dispute");
  return reasons.length ? reasons.join(",") : null;
}

// M1 (brand-30): per-program rule sets
export * from "./programs";
