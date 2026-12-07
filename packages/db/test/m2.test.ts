import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPartner, enrollProgram, myFunnel, processInboundEvents, recordProgramEvent, setProgramStatus, setSetting, upsertUser, type Actor, type EnvelopeV2 } from "../src";
import { freshDb } from "./d1";

// M2 (brand-34, RAANNY-B3 approved by Kelvin 7 Nov 2569, FR-R78): Bisedd's payment events of other programs.
const T0 = Date.parse("2026-11-10T03:00:00Z");
const admin: Actor = { kind: "staff", userId: "u-admin", email: "admin@example.test", roles: ["admin"] };
const bisedd: Actor = { kind: "bisedd" };
const cron: Actor = { kind: "system", job: "test-cron" };
const hex = (n: number, len = 32) => n.toString(16).padStart(len, "0");
const at = (ms: number) => new Date(ms + 7 * 3_600_000).toISOString().slice(0, 19) + "+07:00";

let db: D1Database;
let dispose: () => Promise<void>;
let seq = 0;
beforeEach(async () => {
  ({ db, dispose } = await freshDb());
  await setSetting(db, admin, { key: "partner_signup", value: "open" }, T0 - 1000);
  for (const id of ["cars-tokens", "cars-rental"]) await setProgramStatus(db, admin, id, "active", T0 - 1000);
});
afterEach(async () => dispose());

async function partner(sub: string) {
  const userId = await upsertUser(db, { provider: "google", sub, email: `${sub}@example.test`, displayName: sub }, T0);
  const { partnerId, code } = await createPartner(db, { kind: "partner", userId, partnerId: null },
    { type: "individual", displayName: sub, adultConfirmed: true, agreementAccepted: true, email: `${sub}@example.test` }, T0);
  await db.prepare(`UPDATE partners SET status = 'verified' WHERE id = ?`).bind(partnerId).run();
  const p = { kind: "partner" as const, userId, partnerId, code };
  return p;
}
const send = (program: string, type: string, data: Record<string, unknown>) =>
  recordProgramEvent(db, bisedd, { id: `evt_${hex(++seq)}`, type, program, created_at: new Date(T0).toISOString().slice(0, 19) + "Z", api_version: "2026-12", livemode: true, data } as EnvelopeV2, T0);
const ledger = (partnerId: string) =>
  db.prepare(`SELECT kind, amount_satang, program_id FROM ledger_entries WHERE partner_id = ? ORDER BY created_at, kind DESC`).bind(partnerId).all().then((r) => r.results);
const results = () => db.prepare(`SELECT event_id, status, result FROM inbound_events ORDER BY received_at, event_id`).all<{ event_id: string; status: string; result: string }>().then((r) => r.results.map((x) => `${x.status}: ${x.result}`));

describe("FR-R78 payments of other programs from Bisedd (IC-12, RAANNY-B3)", () => {
  it("cars-tokens: payment → 20 % commission; partial refunds claw back in proportion; re-sends count once", async () => {
    const a = await partner("a");
    await enrollProgram(db, a, "cars-tokens", true, T0);
    const pay = { payment_ref: `py_${hex(1)}`, session_ref: "cs_1", customer_ref: `cus_${hex(1, 24)}`, code: a.code, click_id: null, paid_at: at(T0), amount_satang: 32_617, amount_ex_vat_satang: 32_617, vat_satang: 2_283, channel: "promptpay", receipt_no: "RC2611-00009", livemode: true };
    await send("cars-tokens", "referral.attributed", { customer_ref: pay.customer_ref, code: a.code, via: "code", click_id: null, signed_up_at: at(T0) });
    await send("cars-tokens", "payment.succeeded", pay);
    // a refund that arrives before its payment waits; the payment arrives in the same run first by order
    await send("cars-tokens", "payment.refunded", { refund_ref: `rf_${hex(1)}`, payment_ref: pay.payment_ref, customer_ref: pay.customer_ref, amount_satang: 10_000, kind: "refund", refunded_at: at(T0 + 1000) });
    await send("cars-tokens", "payment.succeeded", pay); // the same payment under a new event id
    expect(await processInboundEvents(db, cron, { now: T0 })).toMatchObject({ processed: 4, done: 2, ignored: 2, failed: 0 });
    expect(await results()).toEqual([
      "ignored: attribution noted (the payment carries code/click_id)",
      "done: credited 6523",
      "done: refund, clawback 1999",
      `ignored: duplicate payment ${pay.payment_ref}`,
    ]);
    await send("cars-tokens", "payment.refunded", { refund_ref: `rf_${hex(2)}`, payment_ref: pay.payment_ref, amount_satang: 22_617, kind: "refund", refunded_at: at(T0 + 2000) });
    await send("cars-tokens", "payment.refunded", { refund_ref: `rf_${hex(2)}`, payment_ref: pay.payment_ref, amount_satang: 22_617, kind: "refund", refunded_at: at(T0 + 2000) });
    await processInboundEvents(db, cron, { now: T0 + 5000 });
    expect(await ledger(a.partnerId)).toEqual([
      { kind: "commission", amount_satang: 6_523, program_id: "cars-tokens" },
      { kind: "clawback", amount_satang: -1_999, program_id: "cars-tokens" },
      { kind: "clawback", amount_satang: -4_524, program_id: "cars-tokens" },
    ]);
    expect(await db.prepare(`SELECT refunded_satang FROM conversions WHERE conversion_ref = ?`).bind(pay.payment_ref).first()).toEqual({ refunded_satang: 32_617 });
    // the next payment of the same owner goes to A (bound 12 months) even without a code
    await send("cars-tokens", "payment.succeeded", { ...pay, payment_ref: `py_${hex(2)}`, code: null, amount_satang: 55_981 });
    await processInboundEvents(db, cron, { now: T0 + 6000 });
    expect((await ledger(a.partnerId)).at(-1)).toEqual({ kind: "commission", amount_satang: 11_196, program_id: "cars-tokens" });
  });

  it("#raanny-stats (KOOL 7 Dec 2569): /app/stats and my_stats count program purchases like my_commissions does", async () => {
    const a = await partner("a");
    const b = await partner("b");
    await enrollProgram(db, a, "cars-tokens", true, T0);
    const cus = `cus_${hex(7, 24)}`;
    const pay = { payment_ref: `py_${hex(11)}`, customer_ref: cus, code: a.code, click_id: null, paid_at: at(T0), amount_satang: 32_617, livemode: true };
    await send("cars-tokens", "payment.succeeded", pay);
    await send("cars-tokens", "payment.succeeded", { ...pay, payment_ref: `py_${hex(12)}`, amount_satang: 55_981 });
    await send("cars-tokens", "payment.refunded", { refund_ref: `rf_${hex(11)}`, payment_ref: pay.payment_ref, amount_satang: 10_000, kind: "refund", refunded_at: at(T0 + 1000) });
    await processInboundEvents(db, cron, { now: T0 });
    // T0 = 2026-11-10 10:00 Bangkok · same customer twice = one first purchase · commission 6,523 + 11,196 − clawback 1,999
    expect(await myFunnel(db, a, "2026-11-10", "2026-11-10")).toEqual([{
      day: "2026-11-10", key: "#code", clicks: 0, unique_clicks: 0, signups: 0, first_purchases: 1,
      sales_satang: 88_598, refunds_satang: 10_000, commission_satang: 15_720,
    }]);
    const ledgerSum = (await ledger(a.partnerId)).reduce((n, r) => n + Number(r.amount_satang), 0);
    expect(ledgerSum).toBe(15_720);
    expect(await myFunnel(db, a, "2026-11-11", "2026-11-30")).toEqual([]);
    expect(await myFunnel(db, b, "2026-11-01", "2026-11-30")).toEqual([]);
  });

  it("a refund of an unknown payment waits; a manual program only keeps the payment; malformed data fails", async () => {
    const a = await partner("a");
    await enrollProgram(db, a, "cars-rental", true, T0);
    await send("cars-tokens", "payment.refunded", { refund_ref: `rf_${hex(9)}`, payment_ref: `py_${hex(9)}`, amount_satang: 100, refunded_at: at(T0) });
    await send("cars-rental", "payment.succeeded", { payment_ref: `py_${hex(3)}`, code: a.code, paid_at: at(T0), amount_satang: 100_000 });
    await send("cars-tokens", "payment.succeeded", { payment_ref: "nope", paid_at: at(T0), amount_satang: 1 });
    expect(await processInboundEvents(db, cron, { now: T0 })).toMatchObject({ processed: 3, waiting: 1, ignored: 1, failed: 1 });
    expect((await results()).sort()).toEqual([
      "failed: invalid payment.succeeded data",
      "ignored: kept for reference: cars-rental is confirmed by hand at /admin/conversions",
      "pending: payment not received yet",
    ]);
    expect(await ledger(a.partnerId)).toEqual([]);
  });
});
