"use server";

import { redirect } from "next/navigation";
import { mcpConsentClient, mcpCreateCode } from "@raanny/db";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";

// #mcp-all-raanny (MCP-5): the consent page's buttons. Nothing from the form is trusted: the client and its exact
// redirect URI are checked again in @raanny/db before anything is sent back (RFC 9207: iss is always added).
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string) : "");

function back(redirectUri: string, params: Record<string, string>, issuer: string): never {
  const to = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v) to.searchParams.set(k, v);
  to.searchParams.set("iss", issuer);
  redirect(to.toString());
}

export async function mcpConsentAction(form: FormData): Promise<void> {
  const q = new URLSearchParams();
  for (const k of ["response_type", "client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "scope", "resource"]) {
    if (str(form, k)) q.set(k, str(form, k));
  }
  const { actor } = await requireViewer(`/oauth/authorize?${q}`);
  // a staff session (not a partner): the page asks for the partner sign-in
  if (actor.kind !== "partner") redirect(`/oauth/authorize?${q}`);
  const { DB, APP_URL } = await getEnv();
  const issuer = APP_URL.replace(/\/+$/, "");
  const clientId = str(form, "client_id");
  const redirectUri = str(form, "redirect_uri");
  // an unknown client or redirect: never send anyone there
  if (!(await mcpConsentClient(DB, actor, { clientId, redirectUri }))) redirect(`/oauth/authorize?${q}`);
  const state = str(form, "state");
  if (str(form, "decision") !== "allow") back(redirectUri, { error: "access_denied", state }, issuer);
  let code: string;
  try {
    code = await mcpCreateCode(DB, actor, {
      clientId, redirectUri, codeChallenge: str(form, "code_challenge"), codeChallengeMethod: str(form, "code_challenge_method"),
      scope: str(form, "scope") || null, resource: str(form, "resource") || null,
    });
  } catch {
    back(redirectUri, { error: "invalid_request", state }, issuer);
  }
  back(redirectUri, { code, state }, issuer);
}
