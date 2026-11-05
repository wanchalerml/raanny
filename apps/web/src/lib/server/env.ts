import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { D1Database } from "@raanny/db";

// Worker bindings and secrets (SPEC-D1). Secrets are Worker secrets / .dev.vars, never in the repo.
export type Env = {
  DB: D1Database;
  APP_URL: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  LINE_CHANNEL_ID?: string;
  LINE_CHANNEL_SECRET?: string;
  RAANNY_CLICK_SALT?: string;
  /** FR-R64 (R4): AES-256-GCM key, 32 bytes base64 */
  RAANNY_DATA_KEY?: string;
  /** FR-R64 (R4): HMAC key for tax IDs — the same value as Bisedd's raanny_taxid_hmac_key */
  RAANNY_TAXID_HMAC_KEY?: string;
};

export async function getEnv(): Promise<Env> {
  const { env } = await getCloudflareContext({ async: true });
  return env as unknown as Env;
}
