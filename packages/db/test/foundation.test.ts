import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  bkkDate, BKK_DATE_SQL, DbAuthError, DbInputError, getSetting, hasRole, listAudit, setSetting,
  staffRolesForEmail, type Actor,
} from "../src";
import { freshDb } from "./d1";

const partnerA: Actor = { kind: "partner", userId: "u-a", partnerId: "p-a" };
const reviewer: Actor = { kind: "staff", userId: "u-r", email: "reviewer@example.test", roles: ["reviewer"] };
const admin: Actor = { kind: "staff", userId: "u-k", email: "admin@example.test", roles: ["admin"] };
const NOV3 = 1793638800000; // 2026-11-03 00:00 Bangkok

let db: D1Database;
let dispose: () => Promise<void>;
beforeEach(async () => ({ db, dispose } = await freshDb()));
afterEach(async () => dispose());

describe("FR-R21 bkkDate", () => {
  it("turns over at 17:00 UTC", () => {
    expect(bkkDate(Date.parse("2026-11-03T16:59:59.999Z"))).toBe("2026-11-03");
    expect(bkkDate(Date.parse("2026-11-03T17:00:00.000Z"))).toBe("2026-11-04");
    expect(bkkDate(NOV3)).toBe("2026-11-03");
  });

  it("matches the SQL expression", async () => {
    for (const ms of [NOV3 - 1, NOV3, Date.parse("2026-12-31T16:59:59Z"), Date.parse("2026-12-31T17:00:00Z")]) {
      const row = await db.prepare(`SELECT ${BKK_DATE_SQL("?")} AS d`).bind(ms).first<{ d: string }>();
      expect(row?.d, String(ms)).toBe(bkkDate(ms));
    }
  });
});

describe("FR-R47 settings", () => {
  it("are seeded with the spec defaults", async () => {
    expect(await getSetting(db, partnerA, "carry_days")).toBe(30);
    expect(await getSetting(db, partnerA, "attribution_days")).toBe(30);
    expect(await getSetting(db, partnerA, "bind_months", NOV3)).toBeNull();
    // 0009 (brand-07, KOOL for Kelvin 5 Nov 2569): 12 months from 2026-11-06
    expect(await getSetting(db, partnerA, "bind_months", Date.parse("2026-11-05T17:00:00Z"))).toBe(12);
    expect(await getSetting(db, partnerA, "payout_hold_days", Date.parse("2026-11-05T17:00:00Z"))).toBe(30);
    expect(await getSetting(db, partnerA, "min_payout_satang", Date.parse("2026-11-05T17:00:00Z"))).toBe(50_000);
    expect(await getSetting(db, partnerA, "refund_policy")).toBe("deduct_next");
    expect(await getSetting<{ min_satang: number }>(db, partnerA, "anomaly_hold")).toMatchObject({ min_satang: 1000000 });
    expect(await getSetting(db, partnerA, "carry_days", NOV3 - 1)).toBeUndefined();
  });

  it("FR-R54e: a partner or reviewer cannot change them", async () => {
    await expect(setSetting(db, partnerA, { key: "carry_days", value: 45 })).rejects.toBeInstanceOf(DbAuthError);
    await expect(setSetting(db, reviewer, { key: "carry_days", value: 45 })).rejects.toBeInstanceOf(DbAuthError);
    expect(await getSetting(db, partnerA, "carry_days")).toBe(30);
    const n = await db.prepare(`SELECT count(*) AS n FROM audit_log`).first<{ n: number }>();
    expect(n?.n).toBe(0);
  });

  it("an admin change is versioned, audited in the same batch and never retroactive", async () => {
    const now = NOV3 + 86_400_000;
    await setSetting(db, admin, { key: "attribution_days", value: 60, note: "test" }, now);
    expect(await getSetting(db, partnerA, "attribution_days", now)).toBe(60);
    expect(await getSetting(db, partnerA, "attribution_days", now - 1)).toBe(30);
    const audit = await listAudit(db, admin, { table: "settings", id: "attribution_days" });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actor_kind: "staff", actor_id: "u-k", action: "setting.set" });
    await expect(
      setSetting(db, admin, { key: "carry_days", value: 10, effectiveFrom: now - 86_400_000 }, now),
    ).rejects.toBeInstanceOf(DbInputError);
  });

  it("rows are never updated in place", async () => {
    await expect(db.prepare(`UPDATE settings SET value = '99' WHERE key = 'carry_days'`).run()).rejects.toThrow(/never changed/);
  });
});

describe("FR-R33 audit log", () => {
  it("is append-only", async () => {
    await setSetting(db, admin, { key: "carry_days", value: 30 }, NOV3 + 1000);
    await expect(db.prepare(`UPDATE audit_log SET action = 'x'`).run()).rejects.toThrow(/append-only/);
    await expect(db.prepare(`DELETE FROM audit_log`).run()).rejects.toThrow(/append-only/);
  });

  it("FR-R54e: only admin reads it", async () => {
    await expect(listAudit(db, partnerA)).rejects.toBeInstanceOf(DbAuthError);
    await expect(listAudit(db, reviewer)).rejects.toBeInstanceOf(DbAuthError);
    await expect(listAudit(db, { kind: "system", job: "x" })).rejects.toBeInstanceOf(DbAuthError);
    await expect(listAudit(db, admin)).resolves.toEqual([]);
  });
});

describe("FR-R01f staff roles", () => {
  it("admin implies every role; lookup is case-insensitive", async () => {
    expect(hasRole(admin, "payout_approver")).toBe(true);
    expect(hasRole(reviewer, "payout_approver")).toBe(false);
    expect(hasRole(partnerA, "reviewer")).toBe(false);
    await db.prepare(`INSERT INTO staff_roles (email, role, granted_at) VALUES ('kelvin@example.test', 'admin', 1)`).run();
    expect(await staffRolesForEmail(db, " Kelvin@Example.TEST ")).toEqual(["admin"]);
    expect(await staffRolesForEmail(db, "nobody@example.test")).toEqual([]);
    await expect(
      db.prepare(`INSERT INTO staff_roles (email, role, granted_at) VALUES ('Upper@X.test', 'admin', 1)`).run(),
    ).rejects.toThrow();
  });
});

describe("STRICT tables", () => {
  it("reject a value of the wrong type", async () => {
    await expect(
      db.prepare(`INSERT INTO jobs (kind, key, run_after, created_at, updated_at) VALUES ('k', 'x', 'soon', 1, 1)`).run(),
    ).rejects.toThrow();
  });
});
