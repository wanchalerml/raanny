import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  biseddLinkStatus, createLink, createPartner, DbAuthError, lookupCodeForBisedd, markCustomerSelf, myCustomers, myFunnel,
  processInboundEvents, reconcileDay, recordClick, recordInboundEvent, retryDelay, setPrimaryCode, setSetting, upsertUser,
  type Actor, type Envelope,
} from "../src";
import { freshDb } from "./d1";

const T0 = Date.parse("2026-11-10T03:00:00Z"); // 10:00 Bangkok
const DAY = 86_400_000;
const admin: Actor = { kind: "staff", userId: "u-admin", email: "admin@example.test", roles: ["admin"] };
const bisedd: Actor = { kind: "bisedd" };
const cron: Actor = { kind: "system", job: "test-cron" };

let db: D1Database;
let dispose: () => Promise<void>;
beforeEach(async () => {
  ({ db, dispose } = await freshDb());
  await setSetting(db, admin, { key: "partner_signup", value: "open" }, T0 - 1000);
});
afterEach(async () => dispose());

async function newPartner(sub: string): Promise<Actor & { partnerId: string }> {
  const userId = await upsertUser(db, { provider: "google", sub, email: `${sub}@example.test`, displayName: sub }, T0);
  const pre: Actor = { kind: "partner", userId, partnerId: null };
  const { partnerId } = await createPartner(db, pre,
    { type: "individual", displayName: `Partner ${sub}`, adultConfirmed: true, agreementAccepted: true, email: `${sub}@example.test` }, T0);
  return { kind: "partner", userId, partnerId };
}

const iso = (ms: number) => new Date(ms + 7 * 3_600_000).toISOString().slice(0, 19) + "+07:00";
let seq = 0;
const hex = (n: number) => n.toString(16).padStart(24, "0");
function ev(type: string, data: Record<string, unknown>, id = `evt_${hex(++seq)}`): Envelope {
  return { id, type, created_at: new Date(T0).toISOString().slice(0, 19) + "Z", api_version: "2026-11-03", data };
}
const cus = (n: number) => `cus_${hex(n)}`;
const py = (n: number) => `py_${hex(n)}${hex(n).slice(0, 8)}`;
const rf = (n: number) => `rf_${hex(n)}${hex(n).slice(0, 8)}`;
const attributed = (n: number, code: string, via: "link" | "code", clickId: string | null = null, at = T0) =>
  ev("referral.attributed", { customer_ref: cus(n), code, via, click_id: clickId, signed_up_at: iso(at) });
const payment = (n: number, customer: number, satang: number, at = T0 + 3_600_000, extra: Record<string, unknown> = {}) =>
  ev("payment.succeeded", {
    payment_ref: py(n), customer_ref: cus(customer), paid_at: iso(at), amount_ex_vat_satang: satang, vat_satang: Math.floor(satang * 0.07),
    discount_satang: 0, channel: "card", pack_code: "S", is_auto_topup: false, invoice_no: `INV-${n}`, payer_tax_id_hash: null, livemode: true, ...extra,
  });
const refund = (n: number, paymentN: number, customer: number, satang: number, at = T0 + 2 * 3_600_000) =>
  ev("payment.refunded", { refund_ref: rf(n), payment_ref: py(paymentN), customer_ref: cus(customer), amount_ex_vat_satang: satang, kind: "refund", refunded_at: iso(at), livemode: true });

async function send(...events: Envelope[]) {
  for (const e of events) await recordInboundEvent(db, bisedd, e, T0);
}
const run = (now = T0 + 10 * 3_600_000) => processInboundEvents(db, cron, { now });

describe("IC-02 code lookup", () => {
  it("answers Bisedd only, with the primary code for an old code, and 404 for unknown codes", async () => {
    const p = await newPartner("a");
    const first = (await db.prepare(`SELECT code FROM referral_codes WHERE partner_id = ?`).bind(p.partnerId).first<{ code: string }>())!.code;
    await setPrimaryCode(db, p, "KRUA", T0 + 1000);
    expect(await lookupCodeForBisedd(db, bisedd, first.toLowerCase())).toEqual({ code: first, primary_code: "KRUA", display_name: "Partner a", active: true });
    expect(await lookupCodeForBisedd(db, bisedd, "NOPE1")).toBeNull();
    expect(await lookupCodeForBisedd(db, bisedd, "bad code!")).toBeNull();
    await expect(lookupCodeForBisedd(db, p, "KRUA")).rejects.toBeInstanceOf(DbAuthError);
    await db.prepare(`UPDATE partners SET status = 'suspended' WHERE id = ?`).bind(p.partnerId).run();
    expect((await lookupCodeForBisedd(db, bisedd, "KRUA"))?.active).toBe(false);
  });
});

describe("IC-03 inbox (FR-R62)", () => {
  it("stores an event once, ignores unknown types and accepts only the Bisedd actor", async () => {
    const e = ev("referral.attributed", { customer_ref: cus(1), code: "X", via: "code", signed_up_at: iso(T0) });
    expect(await recordInboundEvent(db, bisedd, e, T0)).toEqual({ duplicate: false });
    expect(await recordInboundEvent(db, bisedd, e, T0 + 60_000)).toEqual({ duplicate: true });
    await recordInboundEvent(db, bisedd, ev("something.new", {}), T0);
    const rows = await db.prepare(`SELECT type, status FROM inbound_events ORDER BY type`).all();
    expect(rows.results).toEqual([{ type: "referral.attributed", status: "pending" }, { type: "something.new", status: "ignored" }]);
    await expect(recordInboundEvent(db, cron, e, T0)).rejects.toBeInstanceOf(DbAuthError);
    await expect(recordInboundEvent(db, bisedd, { ...e, id: "bad id!" }, T0)).rejects.toThrow(/invalid event/);
    await expect(processInboundEvents(db, bisedd)).rejects.toBeInstanceOf(DbAuthError);
  });
});

describe("R2 e2e: click → sign-up → purchase → refund shows in the statistics (FR-R18–R20, R40–R42)", () => {
  it("counts a link click, its sign-up, first purchase, sales and refunds on that link", async () => {
    const p = await newPartner("a");
    await setPrimaryCode(db, p, "KRUA", T0);
    const linkId = await createLink(db, p, { slug: "ep3", platform: "tiktok", label: "" }, T0);
    const clickId = await recordClick(db, { partnerId: p.partnerId, linkId, code: "KRUA", at: T0, refHost: "tiktok.com", uaClass: "mobile", visitorHash: "v1" });
    expect(clickId).toMatch(/^c_/);

    await send(attributed(1, "KRUA", "link", clickId, T0 + 60_000), payment(1, 1, 99_000), refund(1, 1, 1, 9_000));
    expect(await run()).toEqual({ processed: 3, done: 3, ignored: 0, waiting: 0, failed: 0 });

    const funnel = await myFunnel(db, p, "2026-11-10", "2026-11-10");
    expect(funnel).toEqual([{ day: "2026-11-10", key: linkId, clicks: 1, unique_clicks: 1, signups: 1, first_purchases: 1, sales_satang: 99_000, refunds_satang: 9_000, commission_satang: 0 }]);
    const customers = await myCustomers(db, p);
    expect(customers).toEqual([{ customer_ref: cus(1), n: 1, via: "link", link_slug: "ep3", signup_day: "2026-11-10", first_purchase_day: "2026-11-10", net_sales_satang: 90_000, bound_until: expect.any(Number), is_self: false }]);
    // brand-07 (0009): bound 12 months from the first purchase
    expect(new Date(customers[0].bound_until!).toISOString().slice(0, 10)).toBe("2027-11-10");
    const sale = await db.prepare(`SELECT status, refunded_satang, partner_id FROM sales`).first();
    expect(sale).toEqual({ status: "pooled", refunded_satang: 9_000, partner_id: p.partnerId });
    const audit = await db.prepare(`SELECT action FROM audit_log WHERE action IN ('customer.attributed','sale.recorded','refund.recorded') ORDER BY id`).all();
    expect(audit.results.map((r) => r.action)).toEqual(["customer.attributed", "sale.recorded", "refund.recorded"]);

    // a full refund before any commission makes the sale "refunded"
    await send(refund(2, 1, 1, 90_000));
    await run();
    expect(await db.prepare(`SELECT status, refunded_satang FROM sales`).first()).toEqual({ status: "refunded", refunded_satang: 99_000 });
    // re-sending is harmless
    await send(refund(2, 1, 1, 90_000, T0), payment(1, 1, 99_000));
    expect(await db.prepare(`SELECT count(*) AS n FROM refunds`).first()).toEqual({ n: 2 });
  });

  it("FR-R41 typed code is its own row; FR-R20 the partner marks their own business", async () => {
    const p = await newPartner("a");
    await setPrimaryCode(db, p, "KRUA", T0);
    await send(attributed(1, "krua", "code"), attributed(2, "KRUA", "link", "c_doesnotexist"), payment(1, 1, 100_000), payment(2, 2, 50_000));
    await run();
    const keys = (await myFunnel(db, p, "2026-11-10", "2026-11-10")).map((r) => [r.key, r.signups, r.sales_satang]);
    expect(keys).toEqual([["", 1, 50_000], ["#code", 1, 100_000]]);
    await markCustomerSelf(db, p, cus(1), T0);
    const after = (await myFunnel(db, p, "2026-11-10", "2026-11-10")).map((r) => [r.key, r.sales_satang]);
    expect(after).toEqual([["", 50_000], ["#self", 100_000]]);
    expect((await myCustomers(db, p)).find((c) => c.customer_ref === cus(1))?.is_self).toBe(true);
  });
});

describe("events out of order", () => {
  it("a purchase before its referral waits as unattributed, then finds its partner", async () => {
    const p = await newPartner("a");
    await setPrimaryCode(db, p, "KRUA", T0);
    await send(payment(1, 1, 120_000));
    await run();
    expect(await db.prepare(`SELECT status, partner_id FROM sales`).first()).toEqual({ status: "unattributed", partner_id: null });
    await send(attributed(1, "KRUA", "code"));
    await run();
    expect(await db.prepare(`SELECT status, partner_id FROM sales`).first()).toEqual({ status: "pooled", partner_id: p.partnerId });
    expect((await myCustomers(db, p))[0].first_purchase_day).toBe("2026-11-10");
  });

  it("a refund before its purchase waits with back-off, then applies; gives up after 3 days", async () => {
    const p = await newPartner("a");
    await setPrimaryCode(db, p, "KRUA", T0);
    await send(attributed(1, "KRUA", "code"), refund(1, 1, 1, 10_000));
    expect(await run(T0)).toMatchObject({ done: 1, waiting: 1 });
    expect(await run(T0 + 60_000)).toMatchObject({ processed: 0 });
    expect(retryDelay(1)).toBe(5 * 60_000);
    expect(retryDelay(20)).toBe(6 * 3_600_000);
    await send(payment(1, 1, 50_000));
    expect(await run(T0 + 10 * 60_000)).toMatchObject({ done: 2 });
    expect(await db.prepare(`SELECT refunded_satang FROM sales`).first()).toEqual({ refunded_satang: 10_000 });

    await send(refund(9, 9, 1, 10_000));
    await run(T0 + 4 * DAY);
    expect(await db.prepare(`SELECT status, result FROM inbound_events WHERE type = 'payment.refunded' AND status <> 'done'`).first())
      .toEqual({ status: "failed", result: "gave up after 3 days: sale not known yet" });
  });

  it("FR-R19 the partner changes only until the first purchase", async () => {
    const a = await newPartner("a");
    const b = await newPartner("b");
    await setPrimaryCode(db, a, "AAAA", T0);
    await setPrimaryCode(db, b, "BBBB", T0);
    await send(attributed(1, "AAAA", "code"));
    await run();
    await send(ev("referral.changed", { customer_ref: cus(1), old_code: "AAAA", new_code: "BBBB", changed_at: iso(T0 + 1000) }));
    await run();
    expect(await myCustomers(db, a)).toEqual([]);
    expect((await myCustomers(db, b)).length).toBe(1);
    await send(payment(1, 1, 100_000, T0 + 2000));
    await run();
    await send(ev("referral.changed", { customer_ref: cus(1), old_code: "BBBB", new_code: "AAAA", changed_at: iso(T0 + DAY) }));
    await run();
    expect((await myCustomers(db, b)).length).toBe(1);
    expect(await db.prepare(`SELECT result FROM inbound_events WHERE status = 'ignored'`).first()).toEqual({ result: "change after the first purchase" });
  });
});

describe("what partners can see (FR-R54e)", () => {
  it("never another partner's customers, an unknown code's customers, or test-mode sales", async () => {
    const a = await newPartner("a");
    const b = await newPartner("b");
    await setPrimaryCode(db, a, "AAAA", T0);
    await send(attributed(1, "AAAA", "code"), attributed(2, "ZZZZ", "code"), payment(1, 1, 100_000), payment(2, 1, 70_000, T0 + 3_700_000, { livemode: false }), payment(3, 2, 30_000));
    await run();
    expect(await myCustomers(db, b)).toEqual([]);
    expect(await myFunnel(db, b, "2026-11-01", "2026-11-30")).toEqual([]);
    await expect(markCustomerSelf(db, b, cus(1), T0)).rejects.toThrow(/ไม่พบลูกค้า/);
    await expect(myCustomers(db, admin)).rejects.toBeInstanceOf(DbAuthError);
    expect((await myFunnel(db, a, "2026-11-10", "2026-11-10"))[0].sales_satang).toBe(100_000);
    expect(await db.prepare(`SELECT partner_id, status FROM sales WHERE payment_ref = ?`).bind(py(3)).first()).toEqual({ partner_id: null, status: "unattributed" });
    await setSetting(db, admin, { key: "count_test_sales", value: true }, Date.now());
    expect((await myFunnel(db, a, "2026-11-10", "2026-11-10"))[0].sales_satang).toBe(170_000);
  });

  it("rejects malformed data instead of guessing", async () => {
    await send(ev("payment.succeeded", { payment_ref: "py_1", customer_ref: cus(1), paid_at: "yesterday", amount_ex_vat_satang: 1.5 }));
    expect(await run()).toMatchObject({ failed: 1 });
  });

  it("FR-R19 bind_months: purchases after the binding ends count for nobody", async () => {
    const a = await newPartner("a");
    await setPrimaryCode(db, a, "AAAA", T0);
    await setSetting(db, admin, { key: "bind_months", value: 12 }, T0);
    await send(attributed(1, "AAAA", "code"), payment(1, 1, 100_000));
    await run();
    const bound = (await myCustomers(db, a))[0].bound_until!;
    expect(new Date(bound).toISOString().slice(0, 10)).toBe("2027-11-10");
    await send(payment(2, 1, 100_000, bound + 1000));
    await run(bound + 10_000);
    expect(await db.prepare(`SELECT status FROM sales WHERE payment_ref = ?`).bind(py(2)).first()).toEqual({ status: "void" });
  });
});

describe("IC-04 / FR-R56 nightly comparison", () => {
  it("adds what Raanny missed, reports differences, and is staff-only to read", async () => {
    const a = await newPartner("a");
    await setPrimaryCode(db, a, "AAAA", T0);
    await send(attributed(1, "AAAA", "code"), payment(1, 1, 100_000), payment(2, 1, 50_000));
    await run();
    const missed = payment(3, 1, 30_000).data;
    const differs = { ...payment(2, 1, 55_000).data };
    const refundMissed = refund(1, 1, 1, 5_000).data;
    const result = await reconcileDay(db, cron, "2026-11-10", { payments: [payment(1, 1, 100_000).data, differs, missed], refunds: [refundMissed] }, T0 + DAY);
    expect(result.status).toBe("mismatch");
    expect(result.added).toBe(2);
    expect(result.mismatches).toEqual([`${py(2)}: Raanny 50000 Bisedd 55000`]);
    // running it again adds nothing new
    expect((await reconcileDay(db, cron, "2026-11-10", { payments: [missed], refunds: [refundMissed] }, T0 + DAY)).added).toBe(0);
    await run(T0 + DAY + 1000);
    expect(await db.prepare(`SELECT source FROM sales WHERE payment_ref = ?`).bind(py(3)).first()).toEqual({ source: "reconcile" });
    expect(await db.prepare(`SELECT count(*) AS n FROM refunds`).first()).toEqual({ n: 1 });
    // Raanny's sale that Bisedd no longer lists
    const r3 = await reconcileDay(db, cron, "2026-11-10", { payments: [], refunds: [] }, T0 + DAY + 2000);
    expect(r3.mismatches.length).toBe(3);

    const status = await biseddLinkStatus(db, admin);
    expect(status.reconcile[0]).toMatchObject({ day: "2026-11-10", status: "mismatch" });
    expect(status.events.done).toBeGreaterThan(0);
    await expect(biseddLinkStatus(db, a)).rejects.toBeInstanceOf(DbAuthError);
    await expect(reconcileDay(db, admin, "2026-11-10", { payments: [], refunds: [] })).rejects.toBeInstanceOf(DbAuthError);
  });
});

describe("B2: referral.changed now says how the new code came (Q-R2-2)", () => {
  it("a change through a link keeps the link for the statistics", async () => {
    const a = await newPartner("a");
    const b = await newPartner("b");
    await setPrimaryCode(db, a, "AAAA", T0);
    await setPrimaryCode(db, b, "BBBB", T0);
    const linkId = await createLink(db, b, { slug: "ep9", platform: "youtube", label: "" }, T0);
    const clickId = await recordClick(db, { partnerId: b.partnerId, linkId, code: "BBBB", at: T0, refHost: null, uaClass: "mobile", visitorHash: "v9" });
    await send(attributed(1, "AAAA", "code"));
    await run();
    await send(ev("referral.changed", { customer_ref: cus(1), old_code: "AAAA", new_code: "BBBB", via: "link", click_id: clickId, changed_at: iso(T0 + 1000) }));
    await run();
    const c = (await myCustomers(db, b))[0];
    expect(c).toMatchObject({ via: "link", link_slug: "ep9" });
  });
});
