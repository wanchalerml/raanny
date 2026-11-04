-- R1: partners, referral codes, links, clicks, rate limits (SPEC FR-R02–R04, FR-R11–R18; SPEC-D1 FR-R01e).
-- STRICT tables; time in ms UTC; Bangkok day as TEXT 'YYYY-MM-DD'. Only packages/db queries these (FR-R54a).

-- FR-R02–R04: one partner per user. status: active (can share, earns) → verified (can be paid, R4).
CREATE TABLE partners (
  id                TEXT    PRIMARY KEY,
  user_id           TEXT    NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
  type              TEXT    NOT NULL CHECK (type IN ('individual', 'juristic')),
  display_name      TEXT    NOT NULL CHECK (length(display_name) BETWEEN 1 AND 40),
  status            TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'verified', 'suspended', 'closed')),
  agreement_version TEXT    NOT NULL,
  agreed_at         INTEGER NOT NULL,
  adult_confirmed   INTEGER NOT NULL CHECK (adult_confirmed = 1),
  socials           TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(socials)),
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
) STRICT;

-- FR-R11, FR-R12: codes are stored upper case; old codes keep working and are never given to anyone else.
CREATE TABLE referral_codes (
  code       TEXT    PRIMARY KEY CHECK (code = upper(code) AND length(code) BETWEEN 4 AND 16),
  partner_id TEXT    NOT NULL REFERENCES partners (id) ON DELETE CASCADE,
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX referral_codes_partner ON referral_codes (partner_id);
CREATE UNIQUE INDEX referral_codes_one_primary ON referral_codes (partner_id) WHERE is_primary = 1;

-- FR-R11: words no partner may take as a code.
CREATE TABLE reserved_codes (
  code   TEXT NOT NULL PRIMARY KEY CHECK (code = upper(code)),
  reason TEXT NOT NULL
) STRICT;

-- FR-R13: one link per clip. Archived links keep their stats and still resolve.
CREATE TABLE links (
  id          TEXT    PRIMARY KEY,
  partner_id  TEXT    NOT NULL REFERENCES partners (id) ON DELETE CASCADE,
  slug        TEXT    NOT NULL CHECK (length(slug) BETWEEN 1 AND 32),
  platform    TEXT    NOT NULL CHECK (platform IN ('tiktok', 'youtube', 'facebook', 'instagram', 'line', 'other')),
  label       TEXT    CHECK (label IS NULL OR length(label) <= 80),
  created_at  INTEGER NOT NULL,
  archived_at INTEGER,
  UNIQUE (partner_id, slug)
) STRICT;

-- FR-R18: one row per landing-page view. No raw IP: visitor_hash = SHA-256(daily salt + IP + UA).
CREATE TABLE clicks (
  id           TEXT    PRIMARY KEY,
  partner_id   TEXT    NOT NULL REFERENCES partners (id) ON DELETE CASCADE,
  link_id      TEXT    REFERENCES links (id) ON DELETE SET NULL,
  code         TEXT    NOT NULL,
  at           INTEGER NOT NULL,
  day          TEXT    NOT NULL,
  ref_host     TEXT,
  ua_class     TEXT    NOT NULL CHECK (ua_class IN ('mobile', 'desktop', 'bot', 'other')),
  visitor_hash TEXT    NOT NULL,
  is_unique    INTEGER NOT NULL CHECK (is_unique IN (0, 1))
) STRICT;
CREATE INDEX clicks_partner_day ON clicks (partner_id, day);
CREATE INDEX clicks_visitor ON clicks (visitor_hash, day, link_id);

-- FR-R18: daily totals (kept after raw clicks are trimmed at 13 months). link_id '' = the plain /p/<code> page.
CREATE TABLE click_daily (
  partner_id    TEXT    NOT NULL REFERENCES partners (id) ON DELETE CASCADE,
  link_id       TEXT    NOT NULL,
  day           TEXT    NOT NULL,
  clicks        INTEGER NOT NULL DEFAULT 0,
  unique_clicks INTEGER NOT NULL DEFAULT 0,
  bot_clicks    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (partner_id, link_id, day)
) STRICT;

-- FR-R01e: fixed-window counters (key = purpose + hash, window = start ms).
CREATE TABLE rate_limits (
  key          TEXT    NOT NULL,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL,
  PRIMARY KEY (key, window_start)
) STRICT;

INSERT INTO reserved_codes (code, reason) VALUES
  ('BISEDD', 'brand'), ('RAANNY', 'brand'), ('RREVX', 'company'), ('HASHBX', 'company'),
  ('ADMIN', 'system'), ('STAFF', 'system'), ('SUPPORT', 'system'), ('OFFICIAL', 'system'),
  ('TEST', 'system'), ('NULL', 'system'), ('UNDEFINED', 'system'), ('ROOT', 'system'),
  ('PARTNER', 'system'), ('LOGIN', 'system'), ('SIGNUP', 'system'), ('HELP', 'system'),
  ('FREE', 'misleading'), ('RICH', 'misleading'), ('MONEY', 'misleading'), ('CASH', 'misleading');

-- FR-R01f: which kind of session the sign-in will create (staff only through Google with a staff_roles email).
ALTER TABLE oauth_states ADD COLUMN session_kind TEXT NOT NULL DEFAULT 'partner' CHECK (session_kind IN ('partner', 'staff'));

-- R1 gate: who may create a partner profile. 'staff_only' until the programme opens (SPEC R6, brand-10).
INSERT INTO settings (key, value, effective_from, note) VALUES
  ('partner_signup', '"staff_only"', 1793638800000, 'R1 · closed | staff_only | open · open only after legal review (R6)');
