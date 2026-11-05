"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  archiveLink, createLink, createPartner, DbAuthError, DbInputError, deleteAllSessions, markCustomerSelf, setPrimaryCode, updateProfile,
  type SocialKey, SOCIAL_KEYS,
} from "@raanny/db";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";

// Server Actions are POST-only and Next.js checks Origin against Host (SPEC-D1 FR-R01d).
export type FormState = { error?: string; ok?: string } | undefined;

function message(e: unknown): string {
  if (e instanceof DbInputError || e instanceof DbAuthError) return e.message;
  console.error(e);
  return "เกิดข้อผิดพลาด ลองใหม่อีกครั้ง";
}

const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string) : "");

export async function onboardAction(_: FormState, form: FormData): Promise<FormState> {
  const { session, actor } = await requireViewer();
  const { DB } = await getEnv();
  try {
    await createPartner(DB, actor, {
      type: str(form, "type"),
      displayName: str(form, "displayName"),
      adultConfirmed: form.get("adult") === "on",
      agreementAccepted: form.get("agree") === "on",
      email: session.email,
    });
  } catch (e) {
    return { error: message(e) };
  }
  redirect("/app/links");
}

export async function setCodeAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireViewer("/app/links");
  const { DB } = await getEnv();
  try {
    const code = await setPrimaryCode(DB, actor, str(form, "code"));
    revalidatePath("/app/links");
    return { ok: `รหัสหลักเป็น ${code} แล้ว` };
  } catch (e) {
    return { error: message(e) };
  }
}

export async function createLinkAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireViewer("/app/links");
  const { DB } = await getEnv();
  try {
    await createLink(DB, actor, { slug: str(form, "slug"), platform: str(form, "platform"), label: str(form, "label") });
    revalidatePath("/app/links");
    return { ok: "สร้างลิงก์แล้ว" };
  } catch (e) {
    return { error: message(e) };
  }
}

export async function archiveLinkAction(form: FormData): Promise<void> {
  const { actor } = await requireViewer("/app/links");
  const { DB } = await getEnv();
  await archiveLink(DB, actor, str(form, "linkId"));
  revalidatePath("/app/links");
}

export async function profileAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireViewer("/app/profile");
  const { DB } = await getEnv();
  const socials: Partial<Record<SocialKey, string>> = {};
  for (const k of SOCIAL_KEYS) socials[k] = str(form, k);
  try {
    await updateProfile(DB, actor, { displayName: str(form, "displayName"), socials });
    revalidatePath("/app", "layout");
    return { ok: "บันทึกแล้ว" };
  } catch (e) {
    return { error: message(e) };
  }
}

export async function signOutEverywhereAction(): Promise<void> {
  const { actor } = await requireViewer("/app/profile");
  const { DB } = await getEnv();
  await deleteAllSessions(DB, actor);
  redirect("/login");
}

export async function markSelfAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireViewer("/app/customers");
  const { DB } = await getEnv();
  try {
    await markCustomerSelf(DB, actor, str(form, "customer"));
    revalidatePath("/app/customers");
    revalidatePath("/app/stats");
    return { ok: "บันทึกว่าเป็นองค์กรของคุณแล้ว" };
  } catch (e) {
    return { error: message(e) };
  }
}
