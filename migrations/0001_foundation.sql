-- R0 foundation on Cloudflare D1 (SQLite). Spec: docs/SPEC.md + docs/SPEC-D1.md (Kelvin approved 4 Nov 2569).
-- Rules: every table STRICT; money is INTEGER satang; time is INTEGER milliseconds UTC; Bangkok dates are
-- computed in TypeScript (bkkDate) and stored as TEXT 'YYYY-MM-DD'. Only packages/db may query (FR-R54a).

-- FR-R01b: one row per Google / LINE account. No provider access or refresh tokens are stored.
CREATE TABLE users (
  id           TEXT    PRIMARY KEY,
  provider     TEXT    NOT NULL CHECK (provider IN ('google', 'line')),
  provider_sub TEXT    NOT NULL,
  email        TEXT,
  display_name TEXT,
  created_at   INTEGER NOT NULL,
  UNIQUE (provider, provider_sub)
) STRICT;

-- FR-R01c: only the SHA-256 of the session token is stored.
CREATE TABLE sessions (
  token_hash TEXT    PRIMARY KEY,
  user_id    TEXT    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind       TEXT    NOT NULL CHECK (kind IN ('partner', 'staff')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX sessions_user ON sessions (user_id);

-- FR-R01a: OAuth state / PKCE verifier / nonce, single use, 10 minutes.
CREATE TABLE oauth_states (
  state         TEXT    PRIMARY KEY,
  provider      TEXT    NOT NULL CHECK (provider IN ('google', 'line')),
  code_verifier TEXT    NOT NULL,
  nonce         TEXT    NOT NULL,
  redirect_to   TEXT,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL
) STRICT;

-- FR-R01e: sign-in history, kept one year.
CREATE TABLE sign_in_events (
  id      INTEGER PRIMARY KEY,
  user_id TEXT    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  at      INTEGER NOT NULL,
  method  TEXT    NOT NULL,
  ua      TEXT
) STRICT;
CREATE INDEX sign_in_events_user ON sign_in_events (user_id, at);

-- FR-R01f: staff are recognised by their Google-verified email (lower case). admin implies every role.
CREATE TABLE staff_roles (
  email      TEXT    NOT NULL CHECK (email = lower(email)),
  role       TEXT    NOT NULL CHECK (role IN ('reviewer', 'payout_approver', 'admin')),
  granted_by TEXT,
  granted_at INTEGER NOT NULL,
  PRIMARY KEY (email, role)
) STRICT;

-- FR-R33, FR-R47, FR-R54c: append-only audit trail.
CREATE TABLE audit_log (
  id           INTEGER PRIMARY KEY,
  at           INTEGER NOT NULL,
  actor_kind   TEXT    NOT NULL CHECK (actor_kind IN ('partner', 'staff', 'system', 'bisedd')),
  actor_id     TEXT,
  action       TEXT    NOT NULL,
  target_table TEXT,
  target_id    TEXT,
  detail       TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(detail))
) STRICT;
CREATE INDEX audit_log_target ON audit_log (target_table, target_id);

CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;

CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;

-- FR-R47: settings with history. A change is a new row; the newest row whose effective_from has passed wins.
CREATE TABLE settings (
  key            TEXT    NOT NULL,
  value          TEXT    NOT NULL CHECK (json_valid(value)),
  effective_from INTEGER NOT NULL,
  set_by         TEXT,
  note           TEXT,
  PRIMARY KEY (key, effective_from)
) STRICT;

CREATE TRIGGER settings_no_update BEFORE UPDATE ON settings
BEGIN
  SELECT RAISE(ABORT, 'settings rows are never changed; add a new row');
END;

-- FR-R61: background work in small resumable pieces (Workers Free gives 10 ms CPU per invocation).
CREATE TABLE jobs (
  id         INTEGER PRIMARY KEY,
  kind       TEXT    NOT NULL,
  key        TEXT    NOT NULL UNIQUE,
  status     TEXT    NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'dead')),
  attempts   INTEGER NOT NULL DEFAULT 0,
  run_after  INTEGER NOT NULL,
  payload    TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(payload)),
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX jobs_due ON jobs (status, run_after);

-- Spec defaults, effective 2026-11-03 00:00 Bangkok (1793638800000). Values still waiting on Kelvin say so.
INSERT INTO settings (key, value, effective_from, note) VALUES
  ('attribution_days', '30', 1793638800000, 'FR-R19 · default until brand-08 is decided'),
  ('bind_months', 'null', 1793638800000, 'FR-R19 · null = no end · default until brand-07 is decided'),
  ('carry_days', '30', 1793638800000, 'FR-R24 · Kelvin 3 Nov 2569: per sale, 30 closes'),
  ('refund_policy', '"deduct_next"', 1793638800000, 'FR-R26 · default until brand-06 is decided'),
  ('anomaly_hold', '{"min_satang":1000000,"multiple":5,"lookback_days":30}', 1793638800000, 'FR-R27 · Kelvin approved 3 Nov 2569');
