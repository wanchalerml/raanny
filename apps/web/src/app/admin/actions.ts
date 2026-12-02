"use server";

import { revalidatePath } from "next/cache";
import {
  addAdjustment, addReservedCode, addTierSchedule, approveBatch, markItemPaid, releaseHeldRun, requestFix, restorePartner, reviewSubmission,
  saveScript, setKitStatus, setScriptStatus, setSetting, suspendPartner, voidItem, type SettingKey,
  confirmConversion, reverseConversion, setProgramRule, setProgramStatus, type ConversionKind, type ProgramStatus,
} from "@raanny/db";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";
import type { FormState } from "@/app/app/actions";

// FR-R05–R07: a reviewer approves or rejects (with a reason the partner sees). The role is checked in @raanny/db.
export async function reviewAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireViewer("/admin/review");
  const { DB } = await getEnv();
  const kind = form.get("kind") === "bank" ? "bank" : "kyc";
  const approve = form.get("decision") === "approve";
  try {
    await reviewSubmission(DB, actor, { kind, id: String(form.get("id") ?? ""), approve, reason: String(form.get("reason") ?? "") });
    revalidatePath("/admin/review");
    return { ok: approve ? "อนุมัติแล้ว" : "ตีกลับแล้ว" };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "เกิดข้อผิดพลาด" };
  }
}

function fail(e: unknown): FormState {
  return { error: e instanceof Error ? e.message : "เกิดข้อผิดพลาด" };
}

// FR-R27: release a held close (reviewer)
export async function releaseAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireViewer("/admin");
  const { DB } = await getEnv();
  try {
    await releaseHeldRun(DB, actor, String(form.get("run") ?? ""), String(form.get("note") ?? ""));
    revalidatePath("/admin");
    return { ok: "ปล่อยยอดแล้ว" };
  } catch (e) {
    return fail(e);
  }
}

// FR-R33: approve a priced run after seeing its total (payout approver, never one's own line)
export async function approveRunAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireViewer("/admin/payouts");
  const { DB } = await getEnv();
  try {
    await approveBatch(DB, actor, String(form.get("batch") ?? ""), Number(form.get("net") ?? "-1"));
    revalidatePath("/admin/payouts");
    return { ok: "อนุมัติแล้ว ดาวน์โหลดไฟล์โอนได้" };
  } catch (e) {
    return fail(e);
  }
}

// After the transfer from RREVX's bank account
export async function paidAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireViewer("/admin/payouts");
  const { DB } = await getEnv();
  try {
    await markItemPaid(DB, actor, String(form.get("item") ?? ""), { bankRef: String(form.get("ref") ?? "") });
    revalidatePath("/admin/payouts");
    return { ok: "บันทึกการโอนแล้ว Bisedd จะออก 50 ทวิ" };
  } catch (e) {
    return fail(e);
  }
}

export async function voidAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireViewer("/admin/payouts");
  const { DB } = await getEnv();
  try {
    await voidItem(DB, actor, String(form.get("item") ?? ""), String(form.get("reason") ?? ""));
    revalidatePath("/admin/payouts");
    return { ok: "ยกเลิกแล้ว ยอดยังอยู่ในบัญชีค่าคอม" };
  } catch (e) {
    return fail(e);
  }
}

const v = (f: FormData, k: string) => String(f.get(k) ?? "");

async function staffDo(path: string, run: (actor: Awaited<ReturnType<typeof requireViewer>>["actor"], db: Awaited<ReturnType<typeof getEnv>>["DB"]) => Promise<unknown>, ok: string): Promise<FormState> {
  const { actor } = await requireViewer(path);
  const { DB } = await getEnv();
  try {
    await run(actor, DB);
    revalidatePath(path);
    return { ok };
  } catch (e) {
    return fail(e);
  }
}

// FR-R46/R47 partners
export async function partnerAction(_: FormState, f: FormData): Promise<FormState> {
  const id = v(f, "partner");
  switch (v(f, "op")) {
    case "fix":
      return staffDo("/admin/partners", (a, db) => requestFix(db, a, id, { rule: v(f, "rule"), url: v(f, "url") || null, note: v(f, "note") }), "บันทึกการขอให้แก้แล้ว");
    case "suspend":
      return staffDo("/admin/partners", (a, db) => suspendPartner(db, a, id, { rule: v(f, "rule"), url: v(f, "url") || null, note: v(f, "note") }), "ระงับแล้ว");
    case "restore":
      return staffDo("/admin/partners", (a, db) => restorePartner(db, a, id, v(f, "note")), "คืนสถานะแล้ว");
    case "adjust": {
      const baht = Number(v(f, "amount"));
      return staffDo("/admin/partners", (a, db) => addAdjustment(db, a, id, Math.round(baht * 100), v(f, "note")), "บันทึกรายการปรับยอดแล้ว");
    }
    default:
      return { error: "ไม่รู้จักคำสั่ง" };
  }
}

export async function reservedCodeAction(_: FormState, f: FormData): Promise<FormState> {
  return staffDo("/admin/settings", (a, db) => addReservedCode(db, a, v(f, "code"), v(f, "reason")), "เพิ่มคำสงวนแล้ว");
}

// FR-R43 kit
export async function kitStatusAction(_: FormState, f: FormData): Promise<FormState> {
  const status = v(f, "status") === "published" ? "published" : "archived";
  return staffDo("/admin/kit", (a, db) => setKitStatus(db, a, v(f, "id"), status), status === "published" ? "เผยแพร่แล้ว" : "เก็บเข้าคลังแล้ว");
}

export async function scriptSaveAction(_: FormState, f: FormData): Promise<FormState> {
  return staffDo("/admin/kit", (a, db) => saveScript(db, a, { id: v(f, "id") || undefined, audience: v(f, "audience"), length: v(f, "length"), title: v(f, "title"), body: v(f, "body") }), "บันทึกเป็นฉบับร่างแล้ว");
}

export async function scriptStatusAction(_: FormState, f: FormData): Promise<FormState> {
  const status = v(f, "status") === "published" ? "published" : "archived";
  return staffDo("/admin/kit", (a, db) => setScriptStatus(db, a, v(f, "id"), status), status === "published" ? "เผยแพร่แล้ว" : "เก็บเข้าคลังแล้ว");
}

// FR-R47 settings: values are typed JSON per key; never back-dated
const SETTING_PARSE: Partial<Record<SettingKey, (raw: string) => unknown>> = {
  attribution_days: (r) => { const n = Number(r); if (!Number.isInteger(n) || n < 1 || n > 365) throw new Error("1–365 วัน"); return n; },
  bind_months: (r) => { if (r.trim() === "") return null; const n = Number(r); if (!Number.isInteger(n) || n < 1 || n > 120) throw new Error("1–120 เดือน หรือเว้นว่าง = ไม่จำกัด"); return n; },
  partner_signup: (r) => { if (!["closed", "staff_only", "open"].includes(r)) throw new Error("closed / staff_only / open"); return r; },
  count_test_sales: (r) => r === "true",
  payout_hold_days: (r) => { const n = Number(r); if (!Number.isInteger(n) || n < 0 || n > 90) throw new Error("0–90 วัน"); return n; },
  min_payout_satang: (r) => { const n = Number(r); if (!Number.isInteger(n) || n < 100 || n > 10_000_000) throw new Error("100–10,000,000 สตางค์ (1–100,000 บาท)"); return n; },
  negative_alert_days: (r) => { const n = Number(r); if (!Number.isInteger(n) || n < 1 || n > 365) throw new Error("1–365 วัน"); return n; },
  // #mcp-all-raanny: false · true · or the referral codes allowed during the trial, e.g. KELVIN or ["KELVIN","KRUA"]
  mcp_enabled: (r) => {
    const t = r.trim();
    if (t === "true") return true;
    if (t === "false" || t === "") return false;
    const codes = (t.startsWith("[") ? (JSON.parse(t) as unknown[]) : t.split(/[\s,]+/)).map((c) => String(c).trim().toUpperCase()).filter(Boolean);
    if (!codes.length || codes.some((c) => !/^[A-Z0-9]{4,16}$/.test(c))) throw new Error('false / true / รหัสพาร์ทเนอร์ เช่น KELVIN หรือ ["KELVIN","KRUA"]');
    return codes;
  },
};

export async function settingAction(_: FormState, f: FormData): Promise<FormState> {
  const key = v(f, "key") as SettingKey;
  const parse = SETTING_PARSE[key];
  if (!parse) return { error: "แก้ค่านี้จากหน้านี้ไม่ได้" };
  return staffDo("/admin/settings", (a, db) => setSetting(db, a, { key, value: parse(v(f, "value")), note: v(f, "note") || undefined }), "บันทึกแล้ว มีผลทันที");
}

// FR-R25 a new rate schedule from a future day
export async function tierAction(_: FormState, f: FormData): Promise<FormState> {
  return staffDo("/admin/settings", async (a, db) => {
    const tiers: [number, number][] = [];
    for (let i = 0; i < 8; i++) {
      const min = v(f, `min${i}`).trim();
      const pct = v(f, `pct${i}`).trim();
      if (!min && !pct) continue;
      tiers.push([Math.round(Number(min) * 100), Math.round(Number(pct) * 100)]);
    }
    await addTierSchedule(db, a, {
      effectiveFrom: v(f, "from"),
      schedule: { tiers, minSatang: Math.round(Number(v(f, "minimum")) * 100), carryDays: Number(v(f, "carry")) },
      note: v(f, "note") || undefined,
    });
  }, "เพิ่มชุดอัตราแล้ว");
}

// M1 (FR-R70/R71): programs — open/pause and change the rule set (admin)
export async function programStatusAction(_: FormState, f: FormData): Promise<FormState> {
  return staffDo("/admin/programs", (a, db) => setProgramStatus(db, a, v(f, "program"), v(f, "status") as ProgramStatus), "บันทึกสถานะแล้ว");
}

export async function programRuleAction(_: FormState, f: FormData): Promise<FormState> {
  return staffDo("/admin/programs", async (a, db) => {
    let rule: unknown;
    try {
      rule = JSON.parse(v(f, "rule"));
    } catch {
      throw new Error("กติกาต้องเป็น JSON");
    }
    await setProgramRule(db, a, v(f, "program"), rule);
  }, "บันทึกกติกาแล้ว มีผลกับ conversion ต่อจากนี้");
}

// M1 (FR-R74): confirm a conversion by hand (manual programs) and reverse one
export async function confirmConversionAction(_: FormState, f: FormData): Promise<FormState> {
  return staffDo("/admin/conversions", async (a, db) => {
    const baht = Number(v(f, "amount") || "0");
    if (!Number.isFinite(baht) || baht < 0) throw new Error("ยอดไม่ถูกต้อง");
    const r = await confirmConversion(db, a, {
      programId: v(f, "program"), partnerId: v(f, "partner"), conversionRef: v(f, "ref").trim(), customerRef: v(f, "customer").trim() || null,
      kind: v(f, "kind") as ConversionKind, amountSatang: Math.round(baht * 100), package: v(f, "package").trim() || null, stage: v(f, "stage").trim() || null,
    });
    if (r.status !== "credited") throw new Error(`บันทึกแล้วแต่ไม่มีค่าแนะนำ: ${r.status}${r.reason ? ` (${r.reason})` : ""}`);
  }, "ยืนยันแล้ว ค่าแนะนำเข้าบัญชีพาร์ทเนอร์");
}

export async function reverseConversionAction(_: FormState, f: FormData): Promise<FormState> {
  return staffDo("/admin/conversions", async (a, db) => { await reverseConversion(db, a, v(f, "program"), v(f, "ref"), v(f, "reason")); }, "ยกเลิกแล้ว หักคืนค่าแนะนำ (ถ้ามี)");
}
