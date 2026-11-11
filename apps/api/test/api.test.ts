import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  approveBatch, createPartner, createSession, markItemPaid, myCommission, newFileKey, payoutRuns, recordFile, reviewSubmission,
  submitBankAccount, submitKyc, myCustomers, myFunnel, recordClick, setPrimaryCode, setSetting, upsertUser, type Actor,
} from "@raanny/db";
import { freshDb } from "../../../packages/db/test/d1";
import worker, { payoutJobs, type Env } from "../src/index";
import { hmacSha256Hex, parseSignatureHeader, verifySignature } from "../src/signature";
import { parseIdCard, toBase64 } from "../src/ocr";

const SECRET = "whsec_test_0123456789abcdef";
const LOOKUP = "lookup_test_0123456789abcdef";
const admin: Actor = { kind: "staff", userId: "u-admin", email: "admin@example.test", roles: ["admin"] };

let db: D1Database;
let dispose: () => Promise<void>;
let env: Env;
beforeEach(async () => {
  ({ db, dispose } = await freshDb());
  env = {
    DB: db, FILES: {} as R2Bucket, APP_URL: "https://raanny.bisedd.com", BISEDD_API_URL: "https://api.bisedd.test",
    BISEDD_WEBHOOK_SECRET: SECRET, RAANNY_LOOKUP_KEY: LOOKUP, BISEDD_PARTNER_API_KEY: "partner_key_test",
  };
  await setSetting(db, admin, { key: "partner_signup", value: "open" }, Date.now() - 1000);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await dispose();
});

async function partner(sub: string, code: string): Promise<{ kind: "partner"; userId: string; partnerId: string }> {
  const userId = await upsertUser(db, { provider: "google", sub, email: `${sub}@example.test`, displayName: sub });
  const { partnerId } = await createPartner(db, { kind: "partner", userId, partnerId: null },
    { type: "individual", displayName: `Partner ${sub}`, adultConfirmed: true, agreementAccepted: true, email: `${sub}@example.test` });
  const p = { kind: "partner" as const, userId, partnerId };
  await setPrimaryCode(db, p, code);
  return p;
}

async function signed(body: string, t = Math.floor(Date.now() / 1000), secret = SECRET) {
  return `t=${t},v1=${await hmacSha256Hex(secret, `${t}.${body}`)}`;
}
async function post(event: unknown, header?: string) {
  const body = JSON.stringify(event);
  return worker.fetch(new Request("https://raanny.bisedd.com/api/v1/bisedd/events", {
    method: "POST", body, headers: { "content-type": "application/json", "bisedd-signature": header ?? (await signed(body)) },
  }), env);
}
const lookup = (code: string, key: string | null = LOOKUP) =>
  worker.fetch(new Request(`https://raanny.bisedd.com/api/v1/codes/${code}`, { headers: key ? { authorization: `Bearer ${key}` } : {} }), env);
const cron = (c: string, at = Date.now()) => worker.scheduled({ cron: c, scheduledTime: at, noRetry() {} } as ScheduledController, env);

const iso = (ms: number) => new Date(ms + 7 * 3_600_000).toISOString().slice(0, 19) + "+07:00";
const now = () => Date.now();
let n = 0;
const event = (type: string, data: Record<string, unknown>) =>
  ({ id: `evt_${(++n).toString(16).padStart(32, "0")}`, type, created_at: new Date().toISOString().slice(0, 19) + "Z", api_version: "2026-11-03", data });
const CUS = "cus_0123456789abcdef01234567";
const PY = "py_0123456789abcdef0123456789abcdef";

describe("raanny-api basics", () => {
  it("answers the health check as JSON that cannot run in a browser", async () => {
    const res = await worker.fetch(new Request("https://raanny.bisedd.com/api/healthz"), env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, service: "raanny-api", schema: { latest: "0011", missing: [], recorded: null },
      jobs: { close: { last_done: null, open_days: 0 }, reconcile: null, inbox: { pending: 0, failed: 0 }, payouts: { open_runs: 0, price_error: false } } });
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; frame-ancestors 'none'");
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("returns 404 JSON for anything else", async () => {
    const res = await worker.fetch(new Request("https://raanny.bisedd.com/api/nope", { method: "POST" }), env);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });
});

describe("IC-03 / FR-R53 signature", () => {
  it("accepts the current or a second v1, rejects old, future, malformed and wrong ones", async () => {
    const body = '{"a":1}';
    const t = 1_793_700_000;
    const good = await signed(body, t);
    expect(await verifySignature(good, body, SECRET, t * 1000)).toBe("ok");
    const other = await hmacSha256Hex("old-secret", `${t}.${body}`);
    expect(await verifySignature(`t=${t},v1=${other},${good.split(",")[1]}`, body, SECRET, t * 1000)).toBe("ok");
    expect(await verifySignature(good, body, SECRET, (t + 301) * 1000)).toBe("expired");
    expect(await verifySignature(good, body, SECRET, (t - 301) * 1000)).toBe("expired");
    expect(await verifySignature(good, body + " ", SECRET, t * 1000)).toBe("mismatch");
    expect(await verifySignature(good, body, "another", t * 1000)).toBe("mismatch");
    expect(await verifySignature("v1=abc", body, SECRET, t * 1000)).toBe("malformed");
    expect(parseSignatureHeader(null)).toBeNull();
  });

  it("matches Bisedd's own signing (FR-333 of wanchalerml/bisedd: HMAC hex of t + '.' + body)", async () => {
    expect(await hmacSha256Hex("key", "The quick brown fox jumps over the lazy dog"))
      .toBe("f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8");
  });
});

describe("IC-03 webhook endpoint (FR-R62)", () => {
  it("stores a verified event once and answers 200; rejects bad signatures and bodies", async () => {
    const e = event("referral.attributed", { customer_ref: CUS, code: "KRUA", via: "code", click_id: null, signed_up_at: iso(now()) });
    const first = await post(e);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ received: true, duplicate: false });
    expect(await (await post(e)).json()).toEqual({ received: true, duplicate: true });
    const bad = await post(e, `t=${Math.floor(now() / 1000)},v1=${"0".repeat(64)}`);
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "invalid_signature", reason: "mismatch" });
    expect((await post({ ...e, id: "" })).status).toBe(400);
    expect((await post("x".repeat(300 * 1024))).status).toBe(413);
    env.BISEDD_WEBHOOK_SECRET = undefined;
    expect((await post(e)).status).toBe(503);
    expect(await db.prepare(`SELECT count(*) AS n FROM inbound_events`).first()).toEqual({ n: 1 });
  });
});

describe("IC-02 code lookup endpoint", () => {
  it("needs the key, accepts the previous key during a switch, answers 200/404 and slows down guessing", async () => {
    await partner("a", "KRUA");
    expect((await lookup("KRUA", null)).status).toBe(401);
    expect((await lookup("KRUA", "wrong")).status).toBe(401);
    const res = await lookup("krua");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ code: "KRUA", primary_code: "KRUA", display_name: "Partner a", active: true });
    expect((await lookup("NOPE1")).status).toBe(404);
    expect((await lookup("%E0%A4")).status).toBe(404);
    env.RAANNY_LOOKUP_KEY_PREVIOUS = "lookup_previous_0123456789";
    expect((await lookup("KRUA", "lookup_previous_0123456789")).status).toBe(200);
    for (let i = 0; i < 30; i++) await lookup("KRUA", "guess");
    expect((await lookup("KRUA", "guess")).status).toBe(429);
    env.RAANNY_LOOKUP_KEY = undefined;
    env.RAANNY_LOOKUP_KEY_PREVIOUS = undefined;
    expect((await lookup("KRUA")).status).toBe(503);
  });
});

describe("R2 e2e (fake Bisedd): click → sign-up → purchase → refund shows in the statistics", () => {
  it("goes through the real HTTP endpoints and the cron", async () => {
    const p = await partner("a", "KRUA");
    const clickId = await recordClick(db, { partnerId: p.partnerId, linkId: null, code: "KRUA", at: now(), refHost: null, uaClass: "mobile", visitorHash: "v" });
    const t = now();
    for (const e of [
      event("referral.attributed", { customer_ref: CUS, code: "KRUA", via: "link", click_id: clickId, signed_up_at: iso(t) }),
      event("payment.succeeded", { payment_ref: PY, customer_ref: CUS, paid_at: iso(t), amount_ex_vat_satang: 249_000, vat_satang: 17_430,
        discount_satang: 0, channel: "promptpay", pack_code: "L", is_auto_topup: false, invoice_no: "INV2611-00001", payer_tax_id_hash: null, livemode: true }),
      event("payment.refunded", { refund_ref: "rf_0123456789abcdef0123456789abcdef", payment_ref: PY, customer_ref: CUS, amount_ex_vat_satang: 49_000,
        kind: "refund", refunded_at: iso(t), livemode: true }),
    ]) expect((await post(e)).status).toBe(200);
    // nothing is applied until the cron (FR-R62)
    expect(await myCustomers(db, p)).toEqual([]);
    await cron("*/5 * * * *");
    const day = new Date(t + 7 * 3_600_000).toISOString().slice(0, 10);
    expect(await myFunnel(db, p, day, day)).toEqual([
      { day, key: "", clicks: 1, unique_clicks: 1, signups: 1, first_purchases: 1, sales_satang: 249_000, refunds_satang: 49_000, commission_satang: 0 },
    ]);
    expect((await myCustomers(db, p))[0]).toMatchObject({ n: 1, net_sales_satang: 200_000, via: "link" });
  });
});

describe("IC-04 nightly comparison (FR-R56)", () => {
  it("pulls yesterday's lists from Bisedd with the partner key and adds what was missed", async () => {
    await partner("a", "KRUA");
    const at = Date.parse("2026-11-10T17:10:00Z"); // 00:10 Bangkok on 11 Nov
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      calls.push(`${url} ${(init.headers as Record<string, string>).authorization}`);
      const list = url.includes("/payments")
        ? [{ payment_ref: PY, customer_ref: CUS, paid_at: "2026-11-10T21:00:00+07:00", amount_ex_vat_satang: 99_000, vat_satang: 6_930,
            discount_satang: 0, channel: "card", pack_code: "M", is_auto_topup: false, invoice_no: "X", payer_tax_id_hash: null, livemode: true }]
        : [];
      return new Response(JSON.stringify({ object: "list", date: "2026-11-10", data: list }), { status: 200 });
    }));
    await cron("10 17 * * *", at);
    expect(calls).toEqual([
      "https://api.bisedd.test/partner/v1/payments?date=2026-11-10 Bearer partner_key_test",
      "https://api.bisedd.test/partner/v1/refunds?date=2026-11-10 Bearer partner_key_test",
    ]);
    expect(await db.prepare(`SELECT status, added FROM reconcile_runs`).first()).toEqual({ status: "ok", added: 1 });
    expect(await db.prepare(`SELECT source, status FROM sales`).first()).toEqual({ source: "reconcile", status: "unattributed" });
  });

  it("records an error the admin can see when Bisedd fails or no key is set", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    await cron("10 17 * * *", Date.parse("2026-11-10T17:10:00Z"));
    env.BISEDD_PARTNER_API_KEY = undefined;
    await cron("10 17 * * *", Date.parse("2026-11-11T17:10:00Z"));
    const rows = await db.prepare(`SELECT day, status, detail FROM reconcile_runs ORDER BY id`).all();
    expect(rows.results).toEqual([
      { day: "2026-11-10", status: "error", detail: JSON.stringify({ error: "Error: Bisedd payments 401" }) },
      { day: "2026-11-11", status: "error", detail: JSON.stringify({ error: "BISEDD_API_URL or BISEDD_PARTNER_API_KEY is not set" }) },
    ]);
  });
});

describe("R3 nightly close in the cron (FR-R22, FR-R60)", () => {
  it("00:10 compares with Bisedd, applies the inbox, then closes yesterday; */5 finishes it", async () => {
    const p = await partner("a", "KRUA");
    const paid = "2026-11-10T14:00:00+07:00";
    // the events arrive an hour after the payment, before the night run (with the real clock they arrived "after" the
    // run once the real date passed 11 Nov 2569 00:10, and the close skipped them)
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse(paid) + 3_600_000);
    for (const e of [
      event("referral.attributed", { customer_ref: CUS, code: "KRUA", via: "code", click_id: null, signed_up_at: paid }),
      event("payment.succeeded", { payment_ref: PY, customer_ref: CUS, paid_at: paid, amount_ex_vat_satang: 249_000, vat_satang: 17_430,
        discount_satang: 0, channel: "card", pack_code: "L", is_auto_topup: false, invoice_no: "X", payer_tax_id_hash: null, livemode: true }),
    ]) expect((await post(e)).status).toBe(200);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify({ object: "list", date: "2026-11-10", data: url.includes("/payments")
      ? [{ payment_ref: PY, customer_ref: CUS, paid_at: paid, amount_ex_vat_satang: 249_000 }] : [] }), { status: 200 })));
    const night = Date.parse("2026-11-10T17:10:00Z");
    vi.setSystemTime(night);
    try {
      await cron("10 17 * * *", night);
      expect(await db.prepare(`SELECT status FROM reconcile_runs`).first()).toEqual({ status: "ok" });
      const mine = await myCommission(db, p, night);
      expect(mine).toMatchObject({ balance_satang: 12_450, held_satang: 12_450, pool_satang: 0 });
      expect(mine.runs[0]).toMatchObject({ close_date: "2026-11-10", rate_bp: 500, commission_satang: 12_450, held: true });
      await cron("*/5 * * * *", night + 300_000);
      expect(await db.prepare(`SELECT day, status FROM close_days`).all().then((r) => r.results)).toEqual([{ day: "2026-11-10", status: "done" }]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("FR-R63 document files through raanny-api", () => {
  function fakeR2() {
    const store = new Map<string, { body: Uint8Array; type?: string }>();
    return {
      store,
      bucket: {
        async put(key: string, body: ReadableStream | ArrayBuffer, opts?: { httpMetadata?: { contentType?: string } }) {
          const buf = body instanceof ReadableStream ? new Uint8Array(await new Response(body).arrayBuffer()) : new Uint8Array(body);
          store.set(key, { body: buf, type: opts?.httpMetadata?.contentType });
          return {};
        },
        async get(key: string) {
          const v = store.get(key);
          return v ? { body: new Blob([v.body]).stream() } : null;
        },
      } as unknown as R2Bucket,
    };
  }
  const put = (token: string | null, body: BodyInit, headers: Record<string, string>, purpose = "id_card") =>
    worker.fetch(new Request(`https://raanny.bisedd.com/api/v1/files?purpose=${purpose}`, {
      method: "PUT", body, headers: { origin: "https://raanny.bisedd.com", ...(token ? { cookie: `x=1; __Host-raanny_session=${token}` } : {}), ...headers },
    }), env);
  const get = (token: string, id: string) =>
    worker.fetch(new Request(`https://raanny.bisedd.com/api/v1/files/${id}`, { headers: { cookie: `__Host-raanny_session=${token}` } }), env);

  it("uploads to R2 for the signed-in partner only, then serves it to the owner and reviewers", async () => {
    const r2 = fakeR2();
    env.FILES = r2.bucket;
    const a = await partner("a", "AAAA");
    const b = await partner("b", "BBBB");
    const { token: ta } = await createSession(db, { userId: a.userId, kind: "partner", method: "google" });
    const { token: tb } = await createSession(db, { userId: b.userId, kind: "partner", method: "google" });
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const h = { "content-type": "image/jpeg", "content-length": String(jpeg.length) };
    expect((await put(null, jpeg, h)).status).toBe(401);
    expect((await worker.fetch(new Request("https://raanny.bisedd.com/api/v1/files?purpose=id_card", { method: "PUT", body: jpeg, headers: { ...h, cookie: `__Host-raanny_session=${ta}`, origin: "https://evil.test" } }), env)).status).toBe(403);
    expect((await put(ta, "<html>", { "content-type": "text/html", "content-length": "6" })).status).toBe(415);
    expect((await put(ta, jpeg, { "content-type": "image/jpeg", "content-length": String(6 * 1024 * 1024) })).status).toBe(413);
    expect((await put(ta, jpeg, h, "passport")).status).toBe(400);
    const ok = await put(ta, jpeg, h);
    expect(ok.status).toBe(201);
    const { id } = (await ok.json()) as { id: string };
    expect([...r2.store.keys()]).toEqual([`verify/${a.partnerId}/${id}`]);

    const mine = await get(ta, id);
    expect(mine.status).toBe(200);
    expect(mine.headers.get("content-security-policy")).toContain("sandbox");
    expect(new Uint8Array(await mine.arrayBuffer())).toEqual(jpeg);
    expect((await get(tb, id)).status).toBe(404);
    await db.prepare(`INSERT INTO staff_roles (email, role, granted_at) VALUES ('rev@example.test', 'reviewer', 0)`).run();
    const ru = await upsertUser(db, { provider: "google", sub: "rev", email: "rev@example.test", displayName: "rev" });
    const { token: tr } = await createSession(db, { userId: ru, kind: "staff", method: "google" });
    expect((await get(tr, id)).status).toBe(200);
    expect(await db.prepare(`SELECT count(*) AS n FROM audit_log WHERE action = 'file.view'`).first()).toEqual({ n: 2 });
  });
});

describe("R4 pay run in the cron: IC-05 pricing and IC-06 paid (fake Bisedd)", () => {
  it("makes the run after 06:00 Bangkok, prices it with Bisedd, and reports the transfer", async () => {
    const KEY = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => i + 7)));
    env.RAANNY_DATA_KEY = KEY;
    const secrets = { dataKeys: { current: 1, keys: { 1: KEY } }, taxIdHmacKey: "hmac-test-key-0123456789abcdef0123456789" };
    const p = await partner("a", "AAAA");
    const file = async (purpose: string) => { const f = newFileKey(p.partnerId); await recordFile(db, p, { ...f, purpose, contentType: "image/png", sizeBytes: 5 }); return f.id; };
    const staff = { kind: "staff" as const, userId: "u-admin", email: "admin@example.test", roles: ["admin" as const] };
    const kyc = await submitKyc(db, p, { legalName: "สมชาย ใจดี", taxId: "1101700207030", address: "99/1 ถนนสุขุมวิท กรุงเทพฯ 10110", fileIds: [await file("id_card"), await file("selfie")] }, secrets);
    const bank = await submitBankAccount(db, p, { bankCode: "014", accountNo: "1112223334", accountName: "สมชาย ใจดี", bookFileId: await file("bank_book") }, secrets);
    await reviewSubmission(db, staff, { kind: "kyc", id: kyc, approve: true });
    await reviewSubmission(db, staff, { kind: "bank", id: bank, approve: true });
    await db.prepare(`INSERT INTO ledger_entries (id, partner_id, kind, amount_satang, entry_date, ref_table, ref_id, created_at) VALUES ('le1', ?, 'commission', 50000, '2026-10-05', 'commission_runs', 'cr1', 0)`).bind(p.partnerId).run();

    const calls: { url: string; body: string; key: string | null }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      const h = init.headers as Record<string, string>;
      calls.push({ url, body: String(init.body), key: h["idempotency-key"] ?? null });
      if (url.endsWith("/partner/v1/payouts")) {
        const req = JSON.parse(String(init.body)) as { items: { item_id: string; gross_satang: number }[] };
        return new Response(JSON.stringify({ items: req.items.map((i) => ({ item_id: i.item_id, expense_ref: "EX2611-0001", wht_rate_bp: 300, wht_satang: 1500, vat_satang: 0, net_satang: i.gross_satang - 1500 })) }), { status: 201 });
      }
      return new Response("{}", { status: 200 });
    }));
    const morning = Date.parse("2026-11-11T00:30:00Z"); // 07:30 Bangkok
    const before = await payoutJobs(env, Date.parse("2026-11-10T22:00:00Z")); // 05:00 Bangkok: too early
    expect(before.made).toBeUndefined();
    await payoutJobs(env, morning);
    expect(calls[0].url).toBe("https://api.bisedd.test/partner/v1/payouts");
    const sent = JSON.parse(calls[0].body);
    expect(sent.pay_date).toBe("2026-11-11");
    expect(calls[0].key).toBe(sent.batch_id);
    expect(sent.items[0]).toMatchObject({ gross_satang: 50000, payee: { type: "individual", legal_name: "สมชาย ใจดี", tax_id: "1101700207030", branch_code: null, vat_registered: false } });
    const [run] = await payoutRuns(db, staff);
    expect(run).toMatchObject({ status: "priced", wht_satang: 1500, net_satang: 48500 });
    await approveBatch(db, { ...staff, userId: "someone-else" }, run.id, 48500);
    await markItemPaid(db, staff, run.items[0].id, { bankRef: "SCB-REF-1" });
    await payoutJobs(env, morning + 300_000);
    const paid = calls.find((c) => c.url.endsWith(`/partner/v1/payouts/${run.items[0].id}/paid`));
    expect(JSON.parse(paid!.body)).toMatchObject({ bank_ref: "SCB-REF-1", amount_satang: 48500 });
    expect((await payoutRuns(db, staff))[0].items[0].sync_error).toBeNull();
  });
});

describe("ops: /api/healthz reports which migrations really ran", () => {
  it("names the tables that are missing", async () => {
    await db.prepare(`DROP TABLE payout_items`).run();
    const body = (await (await worker.fetch(new Request("https://raanny.bisedd.com/api/healthz"), env)).json()) as { schema: { latest: string; missing: string[] } };
    expect(body.schema).toMatchObject({
      latest: "0005",
      missing: ["0006:payout_items", ...["tax_invoice_no", "tax_invoice_date", "tax_invoice_file_id", "tax_invoice_at"].map((c) => `0009:payout_items.${c}`)],
    });
  });
});

describe("ops: the cron keeps going when one step fails", () => {
  it("still processes the inbox and closes when the pay-run tables are missing", async () => {
    // the cron runs at max(real clock, scheduled time): pin the clock to 07:30 Bangkok so the 06:00 pay-run step runs
    // (with the real clock it stopped failing once the real date passed 12 Nov 2569 00:00 Bangkok)
    const at = Date.parse("2026-11-11T00:30:00Z");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at - 300_000);
    await db.prepare(`DROP TABLE payout_items`).run();
    await db.prepare(`DROP TABLE payout_batches`).run();
    const e = event("referral.attributed", { customer_ref: CUS, code: "KRUA", via: "code", click_id: null, signed_up_at: iso(now()) });
    expect((await post(e)).status).toBe(200);
    const errors: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((m: string) => { errors.push(m); });
    vi.setSystemTime(at);
    try {
      await cron("*/5 * * * *", at);
    } finally {
      spy.mockRestore();
      vi.useRealTimers();
    }
    expect(await db.prepare(`SELECT status FROM inbound_events`).first()).toEqual({ status: "done" });
    expect(JSON.parse(errors[0]).errors.payouts).toMatch(/payout_batches/);
    const h = (await (await worker.fetch(new Request("https://raanny.bisedd.com/api/healthz"), env)).json()) as { jobs: unknown; schema: { latest: string } };
    expect(h.schema.latest).toBe("0005");
    expect(h.jobs).toBeNull();
  });
});

describe("ops: /api/healthz also checks columns added with ALTER TABLE", () => {
  it("reports a missing partners.verified_at", async () => {
    await db.prepare(`ALTER TABLE partners DROP COLUMN verified_at`).run();
    const body = (await (await worker.fetch(new Request("https://raanny.bisedd.com/api/healthz"), env)).json()) as { schema: { latest: string; missing: string[] } };
    expect(body.schema).toMatchObject({ latest: "0004", missing: ["0005:partners.verified_at"] });
  });
});

describe("ID card photo → prefill (Kelvin 5 Nov 2569 \"อัพโหลดรูปบัตรแล้ว กรอกให้เลย\")", () => {
  it("keeps only what passes checks: a 13-digit ID with a valid check digit, Thai digits allowed, titles kept", () => {
    expect(parseIdCard('{"name_th":"ชื่อตัวและชื่อสกุล นาย สมชาย ใจดี","id_number":"1 1017 00207 03 0","address":"ที่อยู่ 99/1 ถนนสุขุมวิท"}'))
      .toEqual({ name: "นาย สมชาย ใจดี", tax_id: "1101700207030", address: "99/1 ถนนสุขุมวิท" });
    expect(parseIdCard({ name_th: "นาง ก", id_number: "๑๑๐๑๗๐๐๒๐๗๐๓๐", address: null }).tax_id).toBe("1101700207030");
    expect(parseIdCard('Here: {"name_th": null, "id_number": "1101700207031", "address": "x"}')).toEqual({ name: null, tax_id: null, address: "x" });
    expect(parseIdCard("I cannot read this")).toEqual({ name: null, tax_id: null, address: null });
    expect(toBase64(new Uint8Array([255, 216, 255]))).toBe("/9j/");
  });

  it("is for signed-in partners from Raanny's pages only, sends the image to Workers AI and stores nothing", async () => {
    const p = await partner("a", "AAAA");
    const { token } = await createSession(db, { userId: p.userId, kind: "partner", method: "google" });
    const calls: unknown[] = [];
    env.AI = { run: async (_m: string, input: unknown) => { calls.push(input); return { response: { name_th: "นาย สมชาย ใจดี", id_number: "1101700207030", address: "99/1 กรุงเทพฯ" } }; } } as unknown as Ai;
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
    const req = (headers: Record<string, string>, body: BodyInit = jpeg) =>
      worker.fetch(new Request("https://raanny.bisedd.com/api/v1/ocr/id-card", { method: "POST", body, headers }), env);
    const ok = { origin: "https://raanny.bisedd.com", cookie: `__Host-raanny_session=${token}`, "content-type": "image/jpeg" };
    expect((await req({ ...ok, origin: "https://evil.test" })).status).toBe(403);
    expect((await req({ origin: ok.origin, "content-type": "image/jpeg" })).status).toBe(401);
    expect((await req({ ...ok, "content-type": "image/png" })).status).toBe(415);
    expect((await req(ok, new Uint8Array(800 * 1024))).status).toBe(413);
    const res = await req(ok);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ name: "นาย สมชาย ใจดี", tax_id: "1101700207030", address: "99/1 กรุงเทพฯ" });
    expect(JSON.stringify(calls[0])).toContain("data:image/jpeg;base64,/9j/4AEC");
    const tables = await db.prepare(`SELECT count(*) AS n FROM audit_log WHERE detail LIKE '%1101700207030%'`).first();
    expect(tables).toEqual({ n: 0 });
    env.AI = undefined;
    expect((await req(ok)).status).toBe(503);
  });
});

describe("IC-12 POST /api/v1/events (Partner API 2026-12, M1)", () => {
  const DINO = "dino-secret-0123456789abcdef0123456789";
  const v2 = (over: Record<string, unknown> = {}) => ({
    id: "evt_d1", type: "conversion", program: "dinotrak", created_at: new Date().toISOString().slice(0, 19) + "Z", api_version: "2026-12", livemode: true,
    data: { conversion_ref: "player-1-tutorial", customer_ref: "player-1", code: "KRUA", kind: "tutorial", amount_satang: 0, occurred_at: new Date().toISOString().slice(0, 19) + "Z" },
    ...over,
  });
  async function send(event: unknown, headers: Record<string, string>) {
    return worker.fetch(new Request("https://raanny.bisedd.com/api/v1/events", { method: "POST", body: JSON.stringify(event), headers: { "content-type": "application/json", ...headers } }), env);
  }
  const raanny = async (event: unknown, secret = DINO) => ({ "raanny-signature": await signed(JSON.stringify(event), undefined, secret) });

  it("takes a program's own signature, keeps test events apart, ignores re-sends, and credits on the next cron", async () => {
    const p = await partner("krua", "KRUA");
    await db.prepare(`UPDATE partners SET status = 'verified' WHERE id = ?`).bind(p.partnerId).run();
    await db.prepare(`UPDATE programs SET status = 'active' WHERE id = 'dinotrak'`).run();
    await db.prepare(`INSERT INTO program_enrollments (partner_id, program_id, status, accepted_terms_version, accepted_at, created_at, updated_at) VALUES (?, 'dinotrak', 'approved', '2026-12-draft', 1, 1, 1)`).bind(p.partnerId).run();
    const e = v2();
    expect((await send(e, await raanny(e))).status).toBe(503); // no secret set yet
    env.PROGRAM_SECRET_DINOTRAK = DINO;
    const wrong = await send(e, await raanny(e, "wrong-secret-0123456789abcdef0123"));
    expect(wrong.status).toBe(401); // the sender retries (RAANNY-B3)
    expect(await wrong.json()).toEqual({ error: "invalid_signature", reason: "mismatch" });
    const bad = v2({ program: "nope" });
    expect(await (await send(bad, await raanny(bad))).json()).toEqual({ error: "invalid_event", field: "program" });
    const old = v2({ api_version: "2026-11-03" });
    expect((await send(old, await raanny(old))).status).toBe(400);
    const test = v2({ id: "evt_t1", livemode: false });
    expect(await (await send(test, await raanny(test))).json()).toEqual({ received: true, duplicate: false, test: true });
    expect(await (await send(e, await raanny(e))).json()).toEqual({ received: true, duplicate: false, test: false });
    expect(await (await send(e, await raanny(e))).json()).toEqual({ received: true, duplicate: true, test: false });
    // Bisedd may send for any program with its own signature (M2)
    const fromBisedd = v2({ id: "evt_b1", type: "payment.succeeded", data: { payment_ref: "py_x" } });
    expect(await (await send(fromBisedd, { "bisedd-signature": await signed(JSON.stringify(fromBisedd)) })).json()).toEqual({ received: true, duplicate: false, test: false });
    await cron("*/5 * * * *", Date.now());
    expect(await db.prepare(`SELECT kind, amount_satang, program_id FROM ledger_entries WHERE partner_id = ?`).bind(p.partnerId).all().then((r) => r.results))
      .toEqual([{ kind: "commission", amount_satang: 2000, program_id: "dinotrak" }]);
  });
});
