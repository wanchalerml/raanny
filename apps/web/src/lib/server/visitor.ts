import "server-only";
import { sha256Hex } from "@raanny/db";

// FR-R18: no raw IP is stored. The hash changes every Bangkok day (salt + day), so visitors cannot be followed.
export async function visitorHash(salt: string, day: string, ip: string, ua: string): Promise<string> {
  return sha256Hex(`${salt}|${day}|${ip}|${ua}`);
}
