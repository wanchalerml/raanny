import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addAdjustment, addReservedCode, createPartner, DbAuthError, listKit, listPartners, listScripts, lookupCodeForBisedd,
  newKitKey, openKitAsset, processInboundEvents, profitReport, queueCloseDays, recordInboundEvent, recordKitAsset, requestFix,
  restorePartner, runCloses, saveScript, scriptProblems, setKitStatus, setPrimaryCode, setScriptStatus, setSetting, suspendPartner,
  upsertUser, type Actor,
} from "../src";
import { freshDb } from "./d1";

const T0 = Date.parse("2026-11-10T03:00:00Z");
const admin: Actor = { kind: "staff", userId: "u-admin", email: "admin@example.test", roles: ["admin"] };
const reviewer: Actor = { kind: "staff", userId: "u-rev", email: "rev@example.test", roles: ["reviewer"] };
const cron: Actor = { kind: "system", job: "t" };

let db: D1Database;
let dispose: () => Promise<void>;
beforeEach(async () => {
  ({ db, dispose } = await freshDb());
  await setSetting(db, admin, { key: "partner_signup", value: "open" }, T0 - 1000);
});
afterEach(async () => dispose());

async function partner(sub: string, code: string) {
  const userId = await upsertUser(db, { provider: "google", sub, email: `${sub}@example.test`, displayName: sub }, T0);
  const { partnerId } = await createPartner(db, { kind: "partner", userId, partnerId: null },
    { type: "individual", displayName: `Partner ${sub}`, adultConfirmed: true, agreementAccepted: true, email: `${sub}@example.test` }, T0);
  const p = { kind: "partner" as const, userId, partnerId };
  await setPrimaryCode(db, p, code, T0);
  return p;
}

describe("FR-R43 media kit and scripts", () => {
  it("partners see only published files and scripts; only admins upload and publish", async () => {
    const p = await partner("a", "AAAA");
    const k = newKitKey();
    await expect(recordKitAsset(db, reviewer, { ...k, kind: "logo", title: "โลโก้", contentType: "image/png", sizeBytes: 10 })).rejects.toBeInstanceOf(DbAuthError);
    await expect(recordKitAsset(db, admin, { ...k, kind: "logo", title: "โลโก้", contentType: "text/html", sizeBytes: 10 })).rejects.toThrow(/JPG/);
    await recordKitAsset(db, admin, { ...k, kind: "logo", title: "โลโก้ Bisedd", contentType: "image/png", sizeBytes: 10 }, T0);
    expect(await listKit(db, p)).toEqual([]);
    expect(await openKitAsset(db, p, k.id)).toBeNull();
    expect((await listKit(db, reviewer)).length).toBe(1);
    await setKitStatus(db, admin, k.id, "published", T0);
    expect((await listKit(db, p)).map((a) => a.title)).toEqual(["โลโก้ Bisedd"]);
    expect(await openKitAsset(db, p, k.id)).toMatchObject({ r2Key: k.r2Key });
    expect(await openKitAsset(db, { kind: "partner", userId: "x", partnerId: null }, k.id)).toBeNull();

    // the seeded scripts are drafts until an admin publishes them
    expect(await listScripts(db, p)).toEqual([]);
    expect((await listScripts(db, admin)).length).toBe(4);
    await setScriptStatus(db, admin, "sc_draft_shop_15", "published", T0);
    expect((await listScripts(db, p, { audience: "online_shop" })).map((s) => s.id)).toEqual(["sc_draft_shop_15"]);
    expect(await listScripts(db, p, { audience: "freelance" })).toEqual([]);
    // editing sends it back to draft
    await saveScript(db, admin, { id: "sc_draft_shop_15", audience: "online_shop", length: "15s", title: "ใหม่", body: "ข้อความใหม่ ผมได้รับค่าตอบแทนเมื่อมีการซื้อผ่านลิงก์นี้" }, T0 + 1);
    expect(await listScripts(db, p)).toEqual([]);
    await expect(saveScript(db, p as unknown as Actor, { audience: "online_shop", length: "15s", title: "x", body: "y" })).rejects.toBeInstanceOf(DbAuthError);
  });

  it("refuses to publish a script that hides the payment, promises income or claims a missing feature (FR-R46)", async () => {
    expect(scriptProblems("ใช้ Bisedd ดีมาก ลองเลย ไม่ต้องคิดเยอะ")).toEqual(["ต้องบอกว่าผู้แนะนำได้รับค่าตอบแทน"]);
    expect(scriptProblems("ได้ค่าตอบแทน · ทำแล้วมีรายได้เดือนละหมื่น")).toContain("ห้ามสัญญาหรือชวนเชื่อเรื่องรายได้");
    expect(scriptProblems("ได้ค่าตอบแทน · รองรับ e-Tax by Email")).toContain("ห้ามอ้างฟีเจอร์ที่ Bisedd ยังไม่มี (e-Tax by Email)");
    expect(scriptProblems("ได้ค่าตอบแทน · ชวนเพื่อนมาเป็นพาร์ทเนอร์แล้วได้เพิ่ม")).toContain("ห้ามชวนสมัครพาร์ทเนอร์เพื่อรับผลตอบแทน (ชั้นเดียว)");
    const id = await saveScript(db, admin, { audience: "new_business", length: "60s", title: "เริ่มธุรกิจ", body: "เปิดบริษัทใหม่ มีรายได้หลักแสนแน่นอน ได้ค่าตอบแทน" }, T0);
    await expect(setScriptStatus(db, admin, id, "published", T0)).rejects.toThrow(/รายได้/);
    for (const s of await listScripts(db, admin)) {
      if (s.id.startsWith("sc_draft_")) expect(scriptProblems(s.body), s.id).toEqual([]);
    }
  });
});

describe("FR-R46/R47 suspending, restoring, adjustments, reserved codes", () => {
  it("a suspended partner's code stops working, they earn no new commission, and restoring brings them back", async () => {
    const p = await partner("a", "AAAA");
    await requestFix(db, reviewer, p.partnerId, { rule: "no_disclosure", url: "https://tiktok.com/@a/video/1", note: "ไม่มีป้าย Paid partnership" }, T0);
    await expect(suspendPartner(db, reviewer, p.partnerId, { rule: "spam", note: "สแปม" })).rejects.toBeInstanceOf(DbAuthError);
    await expect(suspendPartner(db, admin, p.partnerId, { rule: "spam", url: "http://x", note: "สแปม" })).rejects.toThrow(/https/);
    await suspendPartner(db, admin, p.partnerId, { rule: "income_claim", note: "คลิปอ้างรายได้เดือนละแสน" }, T0);
    expect((await lookupCodeForBisedd(db, { kind: "bisedd" }, "AAAA"))?.active).toBe(false);
    // a purchase while suspended stays in the pool; no close is made for them
    const bisedd: Actor = { kind: "bisedd" };
    await recordInboundEvent(db, bisedd, { id: "e1", type: "referral.attributed", created_at: "2026-11-10T03:00:00Z", api_version: "2026-11-03",
      data: { customer_ref: "cus_aaaaaaaaaaaaaaaaaaaaaaaa", code: "AAAA", via: "code", click_id: null, signed_up_at: "2026-11-10T10:00:00+07:00" } }, T0);
    await recordInboundEvent(db, bisedd, { id: "e2", type: "payment.succeeded", created_at: "2026-11-10T03:00:00Z", api_version: "2026-11-03",
      data: { payment_ref: "py_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", customer_ref: "cus_aaaaaaaaaaaaaaaaaaaaaaaa", paid_at: "2026-11-10T11:00:00+07:00",
        amount_ex_vat_satang: 699_000, vat_satang: 48_930, channel: "card", livemode: true } }, T0);
    const night = Date.parse("2026-11-10T17:10:00Z");
    await processInboundEvents(db, cron, { now: night });
    await queueCloseDays(db, cron, "2026-11-10", night);
    await runCloses(db, cron, { now: night });
    expect(await db.prepare(`SELECT count(*) AS n FROM commission_runs`).first()).toEqual({ n: 0 });
    const list = await listPartners(db, reviewer, T0);
    expect(list[0]).toMatchObject({ status: "suspended", suspended_reason: "คลิปอ้างรายได้เดือนละแสน", violations: 2, primary_code: "AAAA" });

    await restorePartner(db, admin, p.partnerId, "แก้คลิปแล้ว", T0);
    expect((await lookupCodeForBisedd(db, { kind: "bisedd" }, "AAAA"))?.active).toBe(true);
    expect((await listPartners(db, reviewer, T0))[0].status).toBe("active");
    await expect(listPartners(db, p)).rejects.toBeInstanceOf(DbAuthError);
  });

  it("adjustments are new ledger rows with a reason; reserved codes block new codes", async () => {
    const p = await partner("a", "AAAA");
    await expect(addAdjustment(db, reviewer, p.partnerId, 100, "x")).rejects.toBeInstanceOf(DbAuthError);
    await expect(addAdjustment(db, admin, p.partnerId, 0, "แก้ยอด")).rejects.toThrow(/ไม่เป็น 0/);
    await addAdjustment(db, admin, p.partnerId, -2_500, "ค่าคอมซ้ำจากรอบ 10 พ.ย.", T0);
    expect(await db.prepare(`SELECT kind, amount_satang, note FROM ledger_entries`).first()).toEqual({ kind: "adjustment", amount_satang: -2_500, note: "ค่าคอมซ้ำจากรอบ 10 พ.ย." });
    await addReservedCode(db, admin, "lazada", "brand", T0);
    await expect(setPrimaryCode(db, p, "LAZADA", T0 + 100 * 86_400_000)).rejects.toThrow();
  });
});

describe("FR-R48 profit report matches the ledger", () => {
  it("per partner and per day add up to the same totals as ledger_entries", async () => {
    const a = await partner("a", "AAAA");
    const b = await partner("b", "BBBB");
    const ins = (id: string, p: string, kind: string, n: number, day: string) =>
      db.prepare(`INSERT INTO ledger_entries (id, partner_id, kind, amount_satang, entry_date, ref_table, ref_id, created_at) VALUES (?, ?, ?, ?, ?, 'x', ?, 0)`).bind(id, p, kind, n, day, id).run();
    await ins("l1", a.partnerId, "commission", 189_600, "2026-11-10");
    await ins("l2", a.partnerId, "clawback", -49_800, "2026-11-12");
    await ins("l3", b.partnerId, "commission", 8_850, "2026-11-11");
    await ins("l4", a.partnerId, "payout", -139_800, "2026-11-13");
    await ins("l5", b.partnerId, "commission", 1, "2026-12-01");
    const r = await profitReport(db, admin, "2026-11-01", "2026-11-30");
    expect(r.partners.map((p) => [p.display_name, p.commission_satang, p.clawback_satang, p.paid_satang])).toEqual([
      ["Partner a", 189_600, 49_800, 139_800], ["Partner b", 8_850, 0, 0],
    ]);
    const sum = (k: "commission_satang" | "clawback_satang" | "paid_satang") => [r.partners.reduce((n, p) => n + p[k], 0), r.days.reduce((n, d) => n + d[k], 0)];
    const ledger = async (kind: string) => Math.abs((await db.prepare(`SELECT coalesce(sum(amount_satang),0) AS n FROM ledger_entries WHERE kind = ? AND entry_date BETWEEN '2026-11-01' AND '2026-11-30'`).bind(kind).first<{ n: number }>())!.n);
    expect(sum("commission_satang")).toEqual([await ledger("commission"), await ledger("commission")]);
    expect(sum("clawback_satang")).toEqual([await ledger("clawback"), await ledger("clawback")]);
    expect(sum("paid_satang")).toEqual([await ledger("payout"), await ledger("payout")]);
    await expect(profitReport(db, reviewer, "2026-11-01", "2026-11-30")).rejects.toBeInstanceOf(DbAuthError);
  });
});
