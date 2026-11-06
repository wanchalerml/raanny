import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addAdjustment, canUseProgram, confirmConversion, createLink, createPartner, createPayoutBatch, DbAuthError, enrollProgram, getProgram,
  listConversions, listPrograms, myProgramEarnings, myPrograms, planConversion, processInboundEvents, recordClick, recordProgramEvent,
  reverseConversion, reviewEnrollment, setProgramRule, setProgramStatus, setSetting, upsertUser,
  type Actor, type EnvelopeV2,
} from "../src";
import { freshDb } from "./d1";

// M1 multi-program base (brand-30, FR-R70–R77, IC-12). Bisedd stays program 1; the other programs pay per conversion.
const T0 = Date.parse("2026-11-10T03:00:00Z"); // 10:00 Bangkok
const DAY = 86_400_000;
const admin: Actor = { kind: "staff", userId: "u-admin", email: "admin@example.test", roles: ["admin"] };
const reviewer: Actor = { kind: "staff", userId: "u-rev", email: "rev@example.test", roles: ["reviewer"] };
const cron: Actor = { kind: "system", job: "test-cron" };
const bisedd: Actor = { kind: "bisedd" };

let db: D1Database;
let dispose: () => Promise<void>;
beforeEach(async () => {
  ({ db, dispose } = await freshDb());
  await setSetting(db, admin, { key: "partner_signup", value: "open" }, T0 - 1000);
});
afterEach(async () => dispose());

type P = Actor & { partnerId: string; code: string };
async function partner(sub: string, verified = true): Promise<P> {
  const userId = await upsertUser(db, { provider: "google", sub, email: `${sub}@example.test`, displayName: sub }, T0);
  const { partnerId, code } = await createPartner(db, { kind: "partner", userId, partnerId: null },
    { type: "individual", displayName: `Partner ${sub}`, adultConfirmed: true, agreementAccepted: true, email: `${sub}@example.test` }, T0);
  if (verified) await db.prepare(`UPDATE partners SET status = 'verified' WHERE id = ?`).bind(partnerId).run();
  return { kind: "partner", userId, partnerId, code };
}
const ledger = (p: P) =>
  db.prepare(`SELECT kind, amount_satang, program_id, entry_date FROM ledger_entries WHERE partner_id = ? ORDER BY created_at, kind`).bind(p.partnerId).all()
    .then((r) => r.results);
const run = async (plan: Awaited<ReturnType<typeof planConversion>>) => { if (!plan.duplicate) await db.batch(plan.statements); return plan; };
const conv = (programId: string, ref: string, extra: Partial<Parameters<typeof planConversion>[2]> = {}) =>
  planConversion(db, cron, { programId, conversionRef: ref, eventId: null, kind: "order", amountSatang: 0, occurredAt: T0, source: "webhook", ...extra }, T0);

describe("FR-R70 programs and enrollment (migration 0010)", () => {
  it("Bisedd is program 1 and every partner is in it; the other programs start as drafts", async () => {
    const p = await partner("a");
    const bisedd1 = await getProgram(db, "bisedd");
    expect(bisedd1).toMatchObject({ status: "active", rule: { type: "tiered" }, owner_kind: "internal" });
    expect((await listPrograms(db, p)).map((g) => g.id)).toEqual(["bisedd"]);
    expect((await listPrograms(db, admin)).map((g) => g.id)).toEqual(["bisedd", "cars-tokens", "cars-rental", "delivery", "tsf-stars", "tsf-sponsor", "dinotrak", "platform-build"]);
    expect((await myPrograms(db, p)).map((g) => [g.id, g.enrollment])).toEqual([["bisedd", "approved"]]);
    expect(await canUseProgram(db, p.partnerId, "bisedd")).toBe(true);
  });

  it("only an admin opens a program; Bisedd cannot be paused; a verified partner joins an internal program at once", async () => {
    const v = await partner("v");
    const u = await partner("u", false);
    await expect(enrollProgram(db, v, "cars-tokens", true, T0)).rejects.toThrow(/ยังไม่เปิด/);
    await expect(setProgramStatus(db, reviewer, "cars-tokens", "active", T0)).rejects.toBeInstanceOf(DbAuthError);
    await expect(setProgramStatus(db, admin, "bisedd", "paused", T0)).rejects.toThrow(/Bisedd/);
    await setProgramStatus(db, admin, "cars-tokens", "active", T0);
    await expect(enrollProgram(db, v, "cars-tokens", false, T0)).rejects.toThrow(/ยอมรับ/);
    expect(await enrollProgram(db, v, "cars-tokens", true, T0)).toBe("approved");
    expect(await enrollProgram(db, u, "cars-tokens", true, T0)).toBe("pending");
    // links need the program joined; a pending partner may already share
    await expect(createLink(db, await partner("x"), { slug: "cars1", platform: "tiktok", programId: "cars-tokens" }, T0)).rejects.toThrow(/เข้าร่วม/);
    const id = await createLink(db, u, { slug: "cars1", platform: "tiktok", programId: "cars-tokens" }, T0);
    expect(await db.prepare(`SELECT program_id FROM links WHERE id = ?`).bind(id).first()).toEqual({ program_id: "cars-tokens" });
    await reviewEnrollment(db, reviewer, u.partnerId, "cars-tokens", "suspended", T0);
    expect(await canUseProgram(db, u.partnerId, "cars-tokens")).toBe(false);
    await expect(setProgramRule(db, admin, "cars-tokens", { type: "percent", bp: 0 }, T0)).rejects.toThrow(/กติกา/);
    await expect(setProgramRule(db, admin, "cars-tokens", { type: "tiered" }, T0)).rejects.toThrow(/ขั้นบันได/);
    await setProgramRule(db, admin, "cars-tokens", { type: "percent", bp: 2500 }, T0);
    expect((await getProgram(db, "cars-tokens"))!.rule).toEqual({ type: "percent", bp: 2500 });
  });
});

describe("FR-R71 conversions into the ledger, by program", () => {
  beforeEach(async () => {
    for (const id of ["cars-tokens", "dinotrak", "platform-build"]) await setProgramStatus(db, admin, id, "active", T0 - 1000);
  });

  it("cars-tokens percent 20 %: by code, bound to the partner, re-sent once, reversed with a clawback", async () => {
    const a = await partner("a");
    const b = await partner("b");
    await enrollProgram(db, a, "cars-tokens", true, T0);
    await enrollProgram(db, b, "cars-tokens", true, T0);
    const first = await run(await conv("cars-tokens", "ord-1", { code: a.code.toLowerCase(), customerRef: "owner-1", amountSatang: 32_617 }));
    expect(first).toMatchObject({ status: "credited", commission_satang: 6_523 });
    expect(await conv("cars-tokens", "ord-1", { code: a.code, amountSatang: 32_617 })).toMatchObject({ duplicate: true, commission_satang: 6_523 });
    // the owner stays with A for 12 months even when B's code comes with the next order
    expect(await run(await conv("cars-tokens", "ord-2", { code: b.code, customerRef: "owner-1", amountSatang: 55_981, occurredAt: T0 + DAY }))).toMatchObject({ partner_id: a.partnerId, commission_satang: 11_196 });
    expect(await run(await conv("cars-tokens", "ord-3", { code: b.code, customerRef: "owner-1", amountSatang: 10_000, occurredAt: T0 + 400 * DAY }))).toMatchObject({ status: "not_attributed", reason: "binding ended" });
    expect(await ledger(a)).toEqual([
      { kind: "commission", amount_satang: 6_523, program_id: "cars-tokens", entry_date: "2026-11-10" },
      { kind: "commission", amount_satang: 11_196, program_id: "cars-tokens", entry_date: "2026-11-11" },
    ]);
    expect(await reverseConversion(db, admin, "cars-tokens", "ord-2", "ยกเลิกประกาศ", T0 + 2 * DAY)).toBe(11_196);
    expect(await reverseConversion(db, admin, "cars-tokens", "ord-2", "again", T0 + 3 * DAY)).toBe(0);
    expect((await ledger(a)).at(-1)).toMatchObject({ kind: "clawback", amount_satang: -11_196, program_id: "cars-tokens" });
    expect(await ledger(b)).toEqual([]);
    expect(await myProgramEarnings(db, a)).toEqual([
      { program_id: "bisedd", name: "Bisedd", earned_satang: 0, conversions: 0 },
      { program_id: "cars-tokens", name: "RRevX Cars — Token ประกาศรถ", earned_satang: 6_523, conversions: 1 },
    ]);
  });

  it("dinotrak fixed ฿20 per tutorial via the program's link click, capped per month; not joined = nothing", async () => {
    const a = await partner("a");
    const stranger = await partner("s");
    await enrollProgram(db, a, "dinotrak", true, T0);
    const link = await createLink(db, a, { slug: "dino", platform: "youtube", programId: "dinotrak" }, T0);
    const click = (await recordClick(db, { partnerId: a.partnerId, linkId: link, code: a.code, at: T0 - DAY, refHost: null, uaClass: "mobile", visitorHash: "v1", programId: "dinotrak" }))!;
    expect(await run(await conv("dinotrak", "t-1", { kind: "tutorial", clickId: click }))).toMatchObject({ status: "credited", commission_satang: 2_000 });
    expect(await run(await conv("dinotrak", "s-1", { kind: "signup", clickId: click }))).toMatchObject({ status: "zero", reason: "kind" });
    // a click older than attribution_days, or of another program, does not count
    expect(await run(await conv("dinotrak", "t-old", { kind: "tutorial", clickId: click, occurredAt: T0 + 40 * DAY }))).toMatchObject({ status: "not_attributed" });
    // the ฿1,000 cap itself is unit-tested in commission-core; here a ฿50 cap shows the month total is used
    await setProgramRule(db, admin, "dinotrak", { type: "fixed", amount_satang: 2000, kinds: ["tutorial"], cap_month_satang: 5000 }, T0);
    expect(await run(await conv("dinotrak", "t-2", { kind: "tutorial", clickId: click }))).toMatchObject({ commission_satang: 2_000 });
    expect(await run(await conv("dinotrak", "t-3", { kind: "tutorial", clickId: click }))).toMatchObject({ commission_satang: 1_000, reason: "capped" });
    expect(await run(await conv("dinotrak", "t-4", { kind: "tutorial", clickId: click }))).toMatchObject({ status: "zero", reason: "capped" });
    expect(await run(await conv("dinotrak", "t-5", { kind: "tutorial", clickId: click, occurredAt: Date.parse("2026-12-01T03:00:00Z") }))).toMatchObject({ commission_satang: 2_000 });
    expect(await run(await conv("dinotrak", "t-x", { kind: "tutorial", code: stranger.code }))).toMatchObject({ status: "not_enrolled", partner_id: stranger.partnerId, commission_satang: 0 });
    expect(await ledger(stranger)).toEqual([]);
  });

  it("platform-build fixed package split: admin confirms deposit and delivery by hand (manual programs only)", async () => {
    const a = await partner("a");
    await enrollProgram(db, a, "platform-build", true, T0);
    await expect(confirmConversion(db, reviewer, { programId: "platform-build", partnerId: a.partnerId, conversionRef: "PB-1-dep", kind: "order", amountSatang: 3_900_000, package: "S", stage: "deposit" }, T0))
      .rejects.toBeInstanceOf(DbAuthError);
    await expect(confirmConversion(db, admin, { programId: "cars-tokens", partnerId: a.partnerId, conversionRef: "x", kind: "order", amountSatang: 1 }, T0)).rejects.toThrow(/API/);
    // a partner who has not joined: refused and not stored, so the same reference can be used once they join
    const late = await partner("late");
    await expect(confirmConversion(db, admin, { programId: "platform-build", partnerId: late.partnerId, conversionRef: "PB-9-dep", kind: "order", amountSatang: 1, package: "S", stage: "deposit" }, T0)).rejects.toThrow(/ยังไม่ได้เข้าร่วม/);
    await enrollProgram(db, late, "platform-build", true, T0);
    expect(await confirmConversion(db, admin, { programId: "platform-build", partnerId: late.partnerId, conversionRef: "PB-9-dep", kind: "order", amountSatang: 1, package: "S", stage: "deposit" }, T0)).toMatchObject({ status: "credited" });
    expect(await confirmConversion(db, admin, { programId: "platform-build", partnerId: a.partnerId, conversionRef: "PB-1-dep", customerRef: "shop-1", kind: "order", amountSatang: 3_900_000, package: "S", stage: "deposit" }, T0))
      .toMatchObject({ status: "credited", commission_satang: 195_000 });
    expect(await confirmConversion(db, admin, { programId: "platform-build", partnerId: a.partnerId, conversionRef: "PB-1-del", customerRef: "shop-1", kind: "order", amountSatang: 3_900_000, package: "S", stage: "delivery" }, T0 + 14 * DAY))
      .toMatchObject({ status: "credited", commission_satang: 195_000 });
    await expect(confirmConversion(db, admin, { programId: "platform-build", partnerId: a.partnerId, conversionRef: "PB-1-del", kind: "order", amountSatang: 1, package: "S", stage: "delivery" }, T0)).rejects.toThrow(/บันทึกแล้ว/);
    expect((await ledger(a)).map((l) => [l.kind, l.amount_satang, l.program_id])).toEqual([["commission", 195_000, "platform-build"], ["commission", 195_000, "platform-build"]]);
    expect((await listConversions(db, reviewer, { programId: "platform-build" })).map((c) => c.conversion_ref).sort()).toEqual(["PB-1-del", "PB-1-dep", "PB-9-dep"]);
    expect(await db.prepare(`SELECT count(*) AS n FROM audit_log WHERE action = 'conversion.record'`).first()).toEqual({ n: 3 });
  });

  it("a draft or paused program credits nothing; Bisedd (tiered) is never paid per conversion; partners cannot call any of it", async () => {
    const a = await partner("a");
    await setProgramStatus(db, admin, "dinotrak", "paused", T0);
    expect(await run(await conv("dinotrak", "t-1", { kind: "tutorial", code: a.code }))).toMatchObject({ status: "program_inactive", partner_id: null });
    await expect(conv("bisedd", "b-1", { code: a.code, amountSatang: 100 })).rejects.toThrow(/nightly close/);
    await expect(planConversion(db, a, { programId: "cars-tokens", conversionRef: "x", eventId: null, kind: "order", amountSatang: 1, occurredAt: T0, source: "webhook" }, T0))
      .rejects.toBeInstanceOf(DbAuthError);
    await expect(listConversions(db, a)).rejects.toBeInstanceOf(DbAuthError);
    await expect(reverseConversion(db, a, "cars-tokens", "x", "nope", T0)).rejects.toBeInstanceOf(DbAuthError);
    await expect(myProgramEarnings(db, admin)).rejects.toBeInstanceOf(DbAuthError);
  });
});

describe("IC-12 Partner API 2026-12 through the inbox", () => {
  const env = (program: string, type: string, data: Record<string, unknown>, id: string, livemode = true): EnvelopeV2 =>
    ({ id, type, program, created_at: new Date(T0).toISOString().slice(0, 19) + "Z", api_version: "2026-12", livemode, data });
  const at = new Date(T0 + 7 * 3_600_000).toISOString().slice(0, 19) + "+07:00";

  it("test events are kept apart; live conversions are credited once; a malformed payment of another program fails", async () => {
    await setProgramStatus(db, admin, "cars-tokens", "active", T0);
    const a = await partner("a");
    await enrollProgram(db, a, "cars-tokens", true, T0);
    const data = { conversion_ref: "listing-77", customer_ref: "owner-9", code: a.code, kind: "order", amount_satang: 92_523, occurred_at: at };
    await expect(recordProgramEvent(db, a, env("cars-tokens", "conversion", data, "e1"), T0)).rejects.toBeInstanceOf(DbAuthError);
    await expect(recordProgramEvent(db, cron, { ...env("cars-tokens", "conversion", data, "e1"), api_version: "2026-11-03" }, T0)).rejects.toThrow(/api_version/);
    await expect(recordProgramEvent(db, cron, env("nope", "conversion", data, "e1"), T0)).rejects.toThrow(/program/);
    expect(await recordProgramEvent(db, cron, env("cars-tokens", "conversion", data, "t1", false), T0)).toEqual({ duplicate: false, test: true });
    expect(await recordProgramEvent(db, cron, env("cars-tokens", "conversion", data, "e1"), T0)).toEqual({ duplicate: false, test: false });
    expect(await recordProgramEvent(db, cron, env("cars-tokens", "conversion", data, "e1"), T0)).toEqual({ duplicate: true, test: false });
    // the same conversion under a new event id is not paid twice
    await recordProgramEvent(db, cron, env("cars-tokens", "conversion", data, "e2"), T0);
    await recordProgramEvent(db, bisedd, env("cars-tokens", "payment.succeeded", { payment_ref: "py_x" }, "e3"), T0);
    expect(await processInboundEvents(db, cron, { now: T0 })).toEqual({ processed: 3, done: 1, ignored: 1, waiting: 0, failed: 1 });
    expect(await db.prepare(`SELECT event_id, status, result FROM inbound_events ORDER BY event_id`).all().then((r) => r.results)).toEqual([
      { event_id: "cars-tokens:e1", status: "done", result: "credited 18504" },
      { event_id: "cars-tokens:e2", status: "ignored", result: expect.stringMatching(/^duplicate conversion/) },
      // M2: a payment of another program is used — this one has no paid_at/amount, so it fails (Bisedd sees no retry)
      { event_id: "cars-tokens:e3", status: "failed", result: "invalid payment.succeeded data" },
    ]);
    expect(await db.prepare(`SELECT count(*) AS n FROM test_events`).first()).toEqual({ n: 1 });
    // reversed before the conversion arrives waits; after it, claws back
    await recordProgramEvent(db, cron, env("cars-tokens", "conversion.reversed", { conversion_ref: "listing-77", reason: "refund" }, "e4"), T0 + 1000);
    await processInboundEvents(db, cron, { now: T0 + 2000 });
    expect((await ledger(a)).map((l) => [l.kind, l.amount_satang])).toEqual([["commission", 18_504], ["clawback", -18_504]]);
  });
});

describe("FR-R76 pay runs across programs", () => {
  it("one line per partner; each program's hold_days decides what is payable", async () => {
    await setProgramStatus(db, admin, "cars-tokens", "active", T0);
    const a = await partner("a");
    await db.prepare(`INSERT INTO files (id, partner_id, purpose, r2_key, content_type, size_bytes, created_at) VALUES ('f1', ?, 'id_card', 'k1', 'image/jpeg', 1, 1)`).bind(a.partnerId).run();
    await db.prepare(`INSERT INTO partner_kyc (id, partner_id, type, legal_name, tax_id_enc, tax_id_hash, tax_id_last4, address, file_ids, status, submitted_at) VALUES ('k1', ?, 'individual', 'ชื่อ', 'x', ?, '1234', 'ที่อยู่ยาวพอสมควร', '[]', 'approved', 1)`).bind(a.partnerId, "h".repeat(64)).run();
    await db.prepare(`INSERT INTO partner_bank_accounts (id, partner_id, bank_code, account_no_enc, account_last4, account_name, status, submitted_at) VALUES ('b1', ?, '004', 'x', '1234', 'ชื่อ', 'approved', 1)`).bind(a.partnerId).run();
    await enrollProgram(db, a, "cars-tokens", true, T0);
    await run(await conv("cars-tokens", "o-1", { code: a.code, amountSatang: 300_000, occurredAt: T0 - 2 * DAY })); // 600 baht, 2 days old
    await addAdjustment(db, admin, a.partnerId, 10_000, "test", T0);
    // the default hold (30 days) keeps the 600 baht back: 100 baht < 500 baht minimum
    expect(await createPayoutBatch(db, cron, "2026-11-11", T0)).toMatchObject({ items: 0, waiting: 1 });
    await db.prepare(`UPDATE programs SET hold_days = 0 WHERE id = 'cars-tokens'`).run();
    expect(await createPayoutBatch(db, cron, "2026-11-12", T0)).toMatchObject({ items: 1, gross_satang: 70_000 });
  });
});
