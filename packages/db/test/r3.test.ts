import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addTierSchedule, closePartnerDay, commissionOverview, createPartner, DbAuthError, myCommission, myFunnel,
  processInboundEvents, queueCloseDays, recordInboundEvent, runCloses, scheduleFor, setPrimaryCode, setSetting, upsertUser,
  type Actor, type Envelope,
} from "../src";
import { freshDb } from "./d1";

const DAY = 86_400_000;
const admin: Actor = { kind: "staff", userId: "u-admin", email: "admin@example.test", roles: ["admin"] };
const bisedd: Actor = { kind: "bisedd" };
const cron: Actor = { kind: "system", job: "test" };
const S = 39_000;
const M = 99_000;
const L = 249_000;
const XL = 699_000;

/** 14:00 Bangkok on a day */
const at = (day: string, hour = 14) => Date.parse(`${day}T${String(hour - 7).padStart(2, "0")}:00:00Z`);
/** 00:10 Bangkok the morning after `day` — when the nightly job runs */
const nightAfter = (day: string) => Date.parse(`${day}T17:10:00Z`);
const iso = (ms: number) => new Date(ms + 7 * 3_600_000).toISOString().slice(0, 19) + "+07:00";

let db: D1Database;
let dispose: () => Promise<void>;
let seq = 0;
beforeEach(async () => {
  ({ db, dispose } = await freshDb());
  await setSetting(db, admin, { key: "partner_signup", value: "open" }, at("2026-11-03", 9));
});
afterEach(async () => dispose());

const hex = (n: number, len = 24) => n.toString(16).padStart(len, "0");
const ev = (type: string, data: Record<string, unknown>): Envelope =>
  ({ id: `evt_${hex(++seq, 32)}`, type, created_at: "2026-11-03T00:00:00Z", api_version: "2026-11-03", data });

async function partner(sub: string, code: string): Promise<Actor & { partnerId: string }> {
  const t = at("2026-11-03", 10);
  const userId = await upsertUser(db, { provider: "google", sub, email: `${sub}@example.test`, displayName: sub }, t);
  const { partnerId } = await createPartner(db, { kind: "partner", userId, partnerId: null },
    { type: "individual", displayName: `Partner ${sub}`, adultConfirmed: true, agreementAccepted: true, email: `${sub}@example.test` }, t);
  const p = { kind: "partner" as const, userId, partnerId };
  await setPrimaryCode(db, p, code, t);
  return p;
}

let custSeq = 0;
/** A business that signs up with `code` (returns its number for purchases). */
async function customer(code: string): Promise<number> {
  const n = ++custSeq;
  await recordInboundEvent(db, bisedd, ev("referral.attributed", { customer_ref: `cus_${hex(n)}`, code, via: "code", click_id: null, signed_up_at: iso(at("2026-11-03", 11)) }), at("2026-11-03", 11));
  return n;
}
let paySeq = 0;
async function buy(cust: number, satang: number, day: string, extra: Record<string, unknown> = {}): Promise<string> {
  const ref = `py_${hex(++paySeq, 32)}`;
  await recordInboundEvent(db, bisedd, ev("payment.succeeded", {
    payment_ref: ref, customer_ref: `cus_${hex(cust)}`, paid_at: iso(at(day)), amount_ex_vat_satang: satang, vat_satang: Math.floor(satang * 0.07),
    discount_satang: 0, channel: "card", pack_code: "X", is_auto_topup: false, invoice_no: null, payer_tax_id_hash: null, livemode: true, ...extra,
  }), at(day));
  return ref;
}
let refundSeq = 0;
async function refund(paymentRef: string, cust: number, satang: number, day: string) {
  await recordInboundEvent(db, bisedd, ev("payment.refunded", {
    refund_ref: `rf_${hex(++refundSeq, 32)}`, payment_ref: paymentRef, customer_ref: `cus_${hex(cust)}`, amount_ex_vat_satang: satang,
    kind: "refund", refunded_at: iso(at(day, 15)), livemode: true,
  }), at(day, 15));
}
/** The nightly job for `day`: inbox, queue the day, close everything. */
async function night(day: string) {
  const now = nightAfter(day);
  await processInboundEvents(db, cron, { now, limit: 100 });
  await queueCloseDays(db, cron, day, now);
  let s;
  do s = await runCloses(db, cron, { now, maxPartners: 50 }); while (s.closed > 0);
  return s;
}
async function nights(from: string, to: string) {
  for (let d = from; d <= to; d = new Date(Date.parse(`${d}T00:00:00Z`) + DAY).toISOString().slice(0, 10)) await night(d);
}
const runs = (partnerId: string) =>
  db.prepare(`SELECT close_date, pool_satang, rate_bp, commission_satang, sales_paid, sales_expired, sales_carried, held_reason FROM commission_runs WHERE partner_id = ? ORDER BY close_date`)
    .bind(partnerId).all().then((r) => r.results);
const ledger = (partnerId: string) =>
  db.prepare(`SELECT kind, amount_satang, entry_date FROM ledger_entries WHERE partner_id = ? ORDER BY created_at, kind`).bind(partnerId).all().then((r) => r.results);

describe("R3 nightly close with the SPEC examples (FR-R22–R24)", () => {
  it("ยกยอดแล้วถึง: S + S + M on three days → paid on the third day 1,770 × 5% = 88.50, held as the first commission", async () => {
    const p = await partner("a", "AAAA");
    const c = await customer("AAAA");
    await buy(c, S, "2026-11-10");
    await nights("2026-11-03", "2026-11-10");
    await buy(c, S, "2026-11-11");
    await night("2026-11-11");
    await buy(c, M, "2026-11-12");
    await night("2026-11-12");
    expect(await runs(p.partnerId)).toEqual([
      { close_date: "2026-11-10", pool_satang: 39_000, rate_bp: 0, commission_satang: 0, sales_paid: 0, sales_expired: 0, sales_carried: 1, held_reason: null },
      { close_date: "2026-11-11", pool_satang: 78_000, rate_bp: 0, commission_satang: 0, sales_paid: 0, sales_expired: 0, sales_carried: 2, held_reason: null },
      { close_date: "2026-11-12", pool_satang: 177_000, rate_bp: 500, commission_satang: 8_850, sales_paid: 3, sales_expired: 0, sales_carried: 0, held_reason: "first" },
    ]);
    expect(await ledger(p.partnerId)).toEqual([{ kind: "commission", amount_satang: 8_850, entry_date: "2026-11-12" }]);
    expect(await db.prepare(`SELECT DISTINCT status FROM sales`).all().then((r) => r.results)).toEqual([{ status: "commissioned" }]);
    const mine = await myCommission(db, p, nightAfter("2026-11-12"));
    expect(mine).toMatchObject({ balance_satang: 8_850, commission_satang: 8_850, held_satang: 8_850, pool_satang: 0, min_satang: 100_000 });
    expect((await myFunnel(db, p, "2026-11-10", "2026-11-12")).map((r) => r.commission_satang)).toEqual([1_950, 1_950, 4_950]);
  });

  it("ยอดเก่าหมดอายุ: a sale lives 30 closes, then a later pool is paid without it", async () => {
    const p = await partner("a", "AAAA");
    const c = await customer("AAAA");
    await buy(c, S, "2026-11-10");
    await buy(c, S, "2026-11-14");
    await nights("2026-11-10", "2026-12-08");
    const before = await myCommission(db, p, nightAfter("2026-12-08"));
    expect(before.pool.map((s) => [s.sale_date, s.last_close])).toEqual([["2026-11-10", "2026-12-09"], ["2026-11-14", "2026-12-13"]]);
    await night("2026-12-09");
    expect(await db.prepare(`SELECT status FROM sales WHERE sale_date = '2026-11-10'`).first()).toEqual({ status: "expired" });
    await buy(c, M, "2026-12-10");
    await night("2026-12-10");
    const last = (await runs(p.partnerId)).at(-1);
    expect(last).toMatchObject({ close_date: "2026-12-10", pool_satang: 138_000, rate_bp: 500, commission_satang: 6_900, sales_paid: 2 });
  });

  it("ซื้อส่วนตัว + ลูกค้า: XL + L the same day = 9,480 × 20% = 1,896.00; a large pool later is held", async () => {
    const p = await partner("a", "AAAA");
    const own = await customer("AAAA");
    const other = await customer("AAAA");
    await buy(own, XL, "2026-11-10");
    await buy(other, L, "2026-11-10");
    await nights("2026-11-03", "2026-11-10");
    expect((await runs(p.partnerId)).at(-1)).toMatchObject({ pool_satang: 948_000, rate_bp: 2_000, commission_satang: 189_600, held_reason: "first" });
    // FR-R27: ≥ 10,000 baht and ≥ 5 × the average of the 30 days before → held "large"
    await buy(own, XL, "2026-11-11");
    await buy(other, L, "2026-11-11");
    await buy(other, M, "2026-11-11");
    await night("2026-11-11");
    expect((await runs(p.partnerId)).at(-1)).toMatchObject({ pool_satang: 1_047_000, rate_bp: 2_500, commission_satang: 261_750, held_reason: "large" });
  });
});

describe("FR-R26 refunds", () => {
  it("before the close lower the pool; after it book a clawback at that close's rate (L from a 20% run = −498.00)", async () => {
    const p = await partner("a", "AAAA");
    const c = await customer("AAAA");
    const big = await buy(c, XL, "2026-11-10");
    const l = await buy(c, L, "2026-11-10");
    const small = await buy(c, M, "2026-11-10");
    await refund(small, c, M, "2026-11-10"); // fully refunded before the close: not in the pool
    await nights("2026-11-03", "2026-11-10");
    expect((await runs(p.partnerId)).at(-1)).toMatchObject({ pool_satang: 948_000, rate_bp: 2_000, commission_satang: 189_600 });
    await refund(l, c, L, "2026-11-12");
    await refund(big, c, 100_000, "2026-11-12");
    await processInboundEvents(db, cron, { now: nightAfter("2026-11-12") });
    expect(await ledger(p.partnerId)).toEqual([
      { kind: "commission", amount_satang: 189_600, entry_date: "2026-11-10" },
      { kind: "clawback", amount_satang: -49_800, entry_date: "2026-11-12" },
      { kind: "clawback", amount_satang: -20_000, entry_date: "2026-11-12" },
    ]);
    expect((await myCommission(db, p, nightAfter("2026-11-12"))).balance_satang).toBe(189_600 - 49_800 - 20_000);
  });
});

describe("FR-R29 repeatable and in order", () => {
  it("closing again changes nothing, waits for the inbox, and never closes today", async () => {
    const p = await partner("a", "AAAA");
    const c = await customer("AAAA");
    await buy(c, M, "2026-11-10");
    await buy(c, M, "2026-11-10");
    await nights("2026-11-03", "2026-11-10");
    expect(await closePartnerDay(db, cron, p.partnerId, "2026-11-10", nightAfter("2026-11-10"))).toBeNull();
    expect((await night("2026-11-10")).closed).toBe(0);
    expect((await ledger(p.partnerId)).length).toBe(1);

    await buy(c, M, "2026-11-11"); // still in the inbox at 00:10
    await queueCloseDays(db, cron, "2026-11-11", nightAfter("2026-11-11"));
    expect(await runCloses(db, cron, { now: nightAfter("2026-11-11") })).toMatchObject({ closed: 0, waiting: "1 inbox events first" });
    await expect(queueCloseDays(db, cron, "2026-11-12", nightAfter("2026-11-11"))).rejects.toThrow(/ended/);
    await expect(runCloses(db, admin)).rejects.toBeInstanceOf(DbAuthError);
  });

  it("a missed night is closed day by day before the next one", async () => {
    const p = await partner("a", "AAAA");
    const c = await customer("AAAA");
    await buy(c, S, "2026-11-10");
    await buy(c, M, "2026-11-12");
    await processInboundEvents(db, cron, { now: nightAfter("2026-11-12") });
    await queueCloseDays(db, cron, "2026-11-12", nightAfter("2026-11-12")); // nothing ran on 10 and 11 Nov
    await runCloses(db, cron, { now: nightAfter("2026-11-12"), maxPartners: 50 });
    expect((await runs(p.partnerId)).map((r) => [r.close_date, r.commission_satang])).toEqual([["2026-11-10", 0], ["2026-11-11", 0], ["2026-11-12", 6_900]]);
    expect(await db.prepare(`SELECT count(*) AS n FROM close_days WHERE status = 'done'`).first()).toEqual({ n: 3 });
  });

  it("test-mode purchases stay out unless count_test_sales is on", async () => {
    const p = await partner("a", "AAAA");
    const c = await customer("AAAA");
    await buy(c, XL, "2026-11-10", { livemode: false });
    await nights("2026-11-03", "2026-11-10");
    expect(await runs(p.partnerId)).toEqual([]);
    await setSetting(db, admin, { key: "count_test_sales", value: true }, nightAfter("2026-11-10"));
    await buy(c, S, "2026-11-11");
    await night("2026-11-11");
    expect((await runs(p.partnerId)).at(-1)).toMatchObject({ pool_satang: XL + S, commission_satang: Math.floor((XL + S) * 0.15) });
  });
});

describe("who can see and change what (FR-R54e)", () => {
  it("partners see only their own commission; staff see the overview; only admins add schedules from tomorrow", async () => {
    const a = await partner("a", "AAAA");
    const b = await partner("b", "BBBB");
    const c = await customer("AAAA");
    await buy(c, XL, "2026-11-10");
    await nights("2026-11-03", "2026-11-10");
    expect((await myCommission(db, b, nightAfter("2026-11-10"))).balance_satang).toBe(0);
    await expect(myCommission(db, admin)).rejects.toBeInstanceOf(DbAuthError);
    await expect(commissionOverview(db, a)).rejects.toBeInstanceOf(DbAuthError);
    const o = await commissionOverview(db, admin);
    expect(o.held).toMatchObject([{ partner_id: a.partnerId, close_date: "2026-11-10", held_reason: "first" }]);
    expect(o.owed_satang).toBe(Math.floor(XL * 0.15));

    const next = { tiers: [[100_000, 600]] as [number, number][], minSatang: 100_000, carryDays: 30 };
    await expect(addTierSchedule(db, a, { effectiveFrom: "2026-12-01", schedule: next })).rejects.toBeInstanceOf(DbAuthError);
    await expect(addTierSchedule(db, admin, { effectiveFrom: "2026-11-10", schedule: next }, nightAfter("2026-11-10"))).rejects.toThrow(/พรุ่งนี้/);
    await expect(addTierSchedule(db, admin, { effectiveFrom: "2026-12-01", schedule: { ...next, carryDays: 0 } }, nightAfter("2026-11-10"))).rejects.toThrow(/365/);
    await addTierSchedule(db, admin, { effectiveFrom: "2026-12-01", schedule: next }, nightAfter("2026-11-10"));
    expect((await scheduleFor(db, "2026-11-30")).id).toBe("ts_first");
    expect((await scheduleFor(db, "2026-12-01")).schedule.tiers).toEqual([[100_000, 600]]);
    await expect(db.prepare(`UPDATE tier_schedules SET min_satang = 1`).run()).rejects.toThrow(/never changed/);
    await expect(db.prepare(`DELETE FROM ledger_entries`).run()).rejects.toThrow(/never removed/);
  });
});
