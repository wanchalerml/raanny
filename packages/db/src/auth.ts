import type { D1Database } from "./d1-types";
import { randomToken, sha256Hex, newId } from "./ids";
import { staffRolesForEmail } from "./staff";
import type { Actor } from "./actor";

// SPEC-D1 FR-R01a–f: OAuth state, users, sessions, sign-in history, rate limits.
export type Provider = "google" | "line";
export type SessionKind = "partner" | "staff";

const STATE_TTL_MS = 10 * 60_000;
const PARTNER_SESSION_MS = 30 * 86_400_000;
const PARTNER_RENEW_BELOW_MS = 15 * 86_400_000;
const STAFF_SESSION_MS = 12 * 3_600_000;

export type OAuthStateRow = {
  state: string;
  provider: Provider;
  code_verifier: string;
  nonce: string;
  redirect_to: string | null;
  session_kind: SessionKind;
};

/** Only same-site paths are kept as a post-login destination (no open redirect). */
export function safeRedirectPath(path: string | null | undefined): string | null {
  if (!path || !path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return null;
  // 2000: the MCP consent URL (client_id, redirect_uri, PKCE, state, resource) is longer than the 200 kept before,
  // so a partner who signed in from it landed on /app instead (#mcp-raanny-connect-blocked 7 Dec 2569)
  return path.length <= 2000 ? path : null;
}

export async function createOAuthState(
  db: D1Database,
  input: { provider: Provider; codeVerifier: string; nonce: string; redirectTo?: string | null; sessionKind: SessionKind },
  now: number = Date.now(),
): Promise<string> {
  const state = randomToken(24);
  await db.batch([
    db.prepare(`DELETE FROM oauth_states WHERE expires_at < ?`).bind(now),
    db
      .prepare(
        `INSERT INTO oauth_states (state, provider, code_verifier, nonce, redirect_to, session_kind, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(state, input.provider, input.codeVerifier, input.nonce, safeRedirectPath(input.redirectTo),
        input.sessionKind, now, now + STATE_TTL_MS),
  ]);
  return state;
}

/** Single use: the row is deleted as it is read. Expired or unknown → null. */
export async function consumeOAuthState(
  db: D1Database,
  state: string,
  provider: Provider,
  now: number = Date.now(),
): Promise<OAuthStateRow | null> {
  const row = await db
    .prepare(
      `DELETE FROM oauth_states WHERE state = ? RETURNING state, provider, code_verifier, nonce, redirect_to, session_kind, expires_at`,
    )
    .bind(state)
    .first<OAuthStateRow & { expires_at: number }>();
  if (!row || row.expires_at < now || row.provider !== provider) return null;
  return row;
}

export type Identity = { provider: Provider; sub: string; email: string | null; displayName: string | null };

/** FR-R01b: one user per provider account; email only when the provider verified it. */
export async function upsertUser(db: D1Database, identity: Identity, now: number = Date.now()): Promise<string> {
  if (!identity.sub) throw new Error("identity without subject");
  const email = identity.email?.trim().toLowerCase() || null;
  const row = await db
    .prepare(
      `INSERT INTO users (id, provider, provider_sub, email, display_name, created_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (provider, provider_sub) DO UPDATE SET email = excluded.email, display_name = excluded.display_name
       RETURNING id`,
    )
    .bind(newId("u"), identity.provider, identity.sub, email, identity.displayName?.slice(0, 80) ?? null, now)
    .first<{ id: string }>();
  if (!row) throw new Error("upsertUser failed");
  return row.id;
}

/** FR-R01c: returns the cookie value; only its SHA-256 is stored. */
export async function createSession(
  db: D1Database,
  input: { userId: string; kind: SessionKind; method: string; userAgent?: string | null },
  now: number = Date.now(),
): Promise<{ token: string; expiresAt: number }> {
  const token = randomToken(32);
  const expiresAt = now + (input.kind === "staff" ? STAFF_SESSION_MS : PARTNER_SESSION_MS);
  await db.batch([
    db
      .prepare(`INSERT INTO sessions (token_hash, user_id, kind, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`)
      .bind(await sha256Hex(token), input.userId, input.kind, now, expiresAt),
    db
      .prepare(`INSERT INTO sign_in_events (user_id, at, method, ua) VALUES (?, ?, ?, ?)`)
      .bind(input.userId, now, `${input.method}:${input.kind}`, input.userAgent?.slice(0, 300) ?? null),
  ]);
  return { token, expiresAt };
}

export type SessionUser = {
  userId: string;
  kind: SessionKind;
  email: string | null;
  displayName: string | null;
  expiresAt: number;
  /** set when the partner session was extended: the caller re-sends the cookie */
  renewedUntil: number | null;
};

export async function getSessionUser(
  db: D1Database,
  token: string | undefined | null,
  now: number = Date.now(),
): Promise<SessionUser | null> {
  if (!token || token.length > 100) return null;
  const hash = await sha256Hex(token);
  const row = await db
    .prepare(
      `SELECT s.user_id, s.kind, s.expires_at, u.email, u.display_name
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
    )
    .bind(hash)
    .first<{ user_id: string; kind: SessionKind; expires_at: number; email: string | null; display_name: string | null }>();
  if (!row || row.expires_at <= now) return null;
  let renewedUntil: number | null = null;
  if (row.kind === "partner" && row.expires_at - now < PARTNER_RENEW_BELOW_MS) {
    renewedUntil = now + PARTNER_SESSION_MS;
    await db.prepare(`UPDATE sessions SET expires_at = ? WHERE token_hash = ?`).bind(renewedUntil, hash).run();
  }
  return {
    userId: row.user_id, kind: row.kind, email: row.email, displayName: row.display_name,
    expiresAt: renewedUntil ?? row.expires_at, renewedUntil,
  };
}

export async function deleteSession(db: D1Database, token: string): Promise<void> {
  await db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).bind(await sha256Hex(token)).run();
}

/** "ออกจากระบบทุกเครื่อง": every session of the calling user. */
export async function deleteAllSessions(db: D1Database, actor: Actor): Promise<number> {
  if (actor.kind !== "partner" && actor.kind !== "staff") return 0;
  const r = await db.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(actor.userId).run();
  return r.meta.changes ?? 0;
}

/** Builds the Actor for a signed-in user (FR-R54b). Staff roles are re-read on every request. */
export async function actorForSession(db: D1Database, s: SessionUser): Promise<Actor> {
  if (s.kind === "staff") {
    const roles = s.email ? await staffRolesForEmail(db, s.email) : [];
    if (roles.length) return { kind: "staff", userId: s.userId, email: s.email!, roles };
  }
  const p = await db.prepare(`SELECT id FROM partners WHERE user_id = ?`).bind(s.userId).first<{ id: string }>();
  return { kind: "partner", userId: s.userId, partnerId: p?.id ?? null };
}

/** FR-R01e: fixed-window counter; true = allowed. */
export async function rateLimit(
  db: D1Database,
  key: string,
  limit: number,
  windowMs: number,
  now: number = Date.now(),
): Promise<boolean> {
  const windowStart = now - (now % windowMs);
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT (key, window_start) DO UPDATE SET count = count + 1 RETURNING count`,
    )
    .bind(key, windowStart)
    .first<{ count: number }>();
  return (row?.count ?? 1) <= limit;
}
