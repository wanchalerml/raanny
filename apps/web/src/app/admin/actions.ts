"use server";

import { revalidatePath } from "next/cache";
import { reviewSubmission } from "@raanny/db";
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
