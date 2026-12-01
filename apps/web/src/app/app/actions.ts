"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  archiveLink, createLink, createPartner, dataKeysFromEnv, DbAuthError, DbInputError, deleteAllSessions, markCustomerSelf, setPrimaryCode,
  enrollProgram, revokeMyMcpGrant, submitBankAccount, submitKyc, submitTaxInvoice, updateProfile,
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
    await createLink(DB, actor, { slug: str(form, "slug"), platform: str(form, "platform"), label: str(form, "label"), programId: str(form, "program") || "bisedd" });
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

/** #mcp-all-raanny (MCP-5): the partner ends one AI connection; it stops on its next request. */
export async function revokeMcpGrantAction(form: FormData): Promise<void> {
  const { actor } = await requireViewer("/app/profile");
  const { DB } = await getEnv();
  await revokeMyMcpGrant(DB, actor, str(form, "grantId"));
  revalidatePath("/app/profile");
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

function verificationSecrets(env: Awaited<ReturnType<typeof getEnv>>) {
  return { dataKeys: dataKeysFromEnv(env), taxIdHmacKey: env.RAANNY_TAXID_HMAC_KEY ?? null };
}

// FR-R05/R06
export async function submitKycAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireViewer("/app/verify");
  const env = await getEnv();
  try {
    await submitKyc(env.DB, actor, {
      legalName: str(form, "legalName"), taxId: str(form, "taxId"), address: str(form, "address"),
      branchCode: str(form, "branchCode") || null, vatRegistered: form.get("vat") === "on",
      fileIds: [str(form, "file1"), str(form, "file2"), form.get("vat") === "on" ? str(form, "file3") : ""].filter(Boolean),
    }, verificationSecrets(env));
    revalidatePath("/app/verify");
    return { ok: "ส่งแล้ว ทีมงานจะตรวจและแจ้งผลในหน้านี้" };
  } catch (e) {
    return { error: message(e) };
  }
}

// FR-R07/R08
export async function submitBankAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireViewer("/app/verify");
  const env = await getEnv();
  try {
    await submitBankAccount(env.DB, actor, {
      bankCode: str(form, "bankCode"), accountNo: str(form, "accountNo"), accountName: str(form, "accountName"), bookFileId: str(form, "book") || null,
    }, verificationSecrets(env));
    revalidatePath("/app/verify");
    return { ok: "ส่งแล้ว ทีมงานจะตรวจและแจ้งผลในหน้านี้" };
  } catch (e) {
    return { error: message(e) };
  }
}

// brand-14: a VAT-registered partner's tax invoice for one payout line
export async function taxInvoiceAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireViewer("/app/earnings");
  const env = await getEnv();
  try {
    await submitTaxInvoice(env.DB, actor, str(form, "item"), { number: str(form, "number"), date: str(form, "date"), fileId: str(form, "file") });
    revalidatePath("/app/earnings");
    return { ok: "ส่งใบกำกับภาษีแล้ว ทีมงานจะโอนหลังตรวจ" };
  } catch (e) {
    return { error: message(e) };
  }
}

// M1 (FR-R70): join a program
export async function enrollAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireViewer("/app/programs");
  const { DB } = await getEnv();
  try {
    const status = await enrollProgram(DB, actor, str(form, "program"), form.get("accept") === "on");
    revalidatePath("/app/programs");
    return { ok: status === "approved" ? "เข้าร่วมแล้ว สร้างลิงก์ของโปรแกรมนี้ได้ที่หน้าลิงก์และ QR" : "บันทึกแล้ว จะเริ่มนับค่าแนะนำเมื่อยืนยันตัวตนผ่าน" };
  } catch (e) {
    return { error: message(e) };
  }
}
