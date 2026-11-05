"use server";

import { revalidatePath } from "next/cache";
import { approveBatch, markItemPaid, releaseHeldRun, reviewSubmission, voidItem } from "@raanny/db";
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
