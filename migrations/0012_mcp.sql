-- #mcp-all-raanny (MCP-5, KOOL v105 · Kelvin 2 Dec 2569 "ทำ mcp เพิ่มให้ทุก platform"): a partner connects Claude
-- (raanny.bisedd.com/mcp) with OAuth 2.1 and Claude reads their own links, statistics, commission and programs.
-- Read only, no money path. Every code and token is kept as sha256 only. The whole thing is off until an admin turns
-- on the setting mcp_enabled.

-- RFC 7591 Dynamic Client Registration: public clients only (no secret), redirect URIs on claude.ai / claude.com or
-- loopback (checked in packages/db/src/mcp.ts).
CREATE TABLE mcp_clients (
  id            TEXT    PRIMARY KEY,
  name          TEXT    NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  redirect_uris TEXT    NOT NULL CHECK (json_valid(redirect_uris) AND json_type(redirect_uris) = 'array'),
  created_at    INTEGER NOT NULL
) STRICT;
CREATE INDEX mcp_clients_created ON mcp_clients (created_at);

-- One consent of a partner to one client. Revoking it ends every token at once (checked on every request).
CREATE TABLE mcp_grants (
  id            TEXT    PRIMARY KEY,
  partner_id    TEXT    NOT NULL REFERENCES partners (id),
  user_id       TEXT    NOT NULL REFERENCES users (id),
  client_id     TEXT    NOT NULL REFERENCES mcp_clients (id),
  scope         TEXT    NOT NULL CHECK (scope = 'read'),
  created_at    INTEGER NOT NULL,
  last_used_at  INTEGER,
  revoked_at    INTEGER,
  revoked_why   TEXT    CHECK (revoked_why IS NULL OR revoked_why IN ('partner', 'client', 'code_reuse', 'refresh_reuse', 'staff')),
  -- 60 calls a minute per grant (MCP-0)
  rate_window   INTEGER NOT NULL DEFAULT 0,
  rate_count    INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX mcp_grants_partner ON mcp_grants (partner_id, revoked_at);

-- Authorization codes: one use, 5 minutes, PKCE S256 only. A second use revokes the grant made from it (OAuth 2.1 §4.1.3).
CREATE TABLE mcp_auth_codes (
  code_hash      TEXT    PRIMARY KEY CHECK (length(code_hash) = 64),
  client_id      TEXT    NOT NULL REFERENCES mcp_clients (id),
  partner_id     TEXT    NOT NULL REFERENCES partners (id),
  user_id        TEXT    NOT NULL REFERENCES users (id),
  redirect_uri   TEXT    NOT NULL,
  code_challenge TEXT    NOT NULL CHECK (length(code_challenge) BETWEEN 43 AND 128),
  scope          TEXT    NOT NULL CHECK (scope = 'read'),
  resource       TEXT,
  created_at     INTEGER NOT NULL,
  expires_at     INTEGER NOT NULL,
  used_at        INTEGER,
  grant_id       TEXT    REFERENCES mcp_grants (id)
) STRICT;

-- Access tokens (1 hour) and refresh tokens (30 days, rotated on every use; a rotated one used again after 30 s
-- revokes the whole grant).
CREATE TABLE mcp_tokens (
  token_hash  TEXT    PRIMARY KEY CHECK (length(token_hash) = 64),
  grant_id    TEXT    NOT NULL REFERENCES mcp_grants (id),
  kind        TEXT    NOT NULL CHECK (kind IN ('access', 'refresh')),
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  rotated_at  INTEGER
) STRICT;
CREATE INDEX mcp_tokens_grant ON mcp_tokens (grant_id, kind);

-- the switch, off (MCP-0: on only after KOOL has tried every tool from Claude.ai)
INSERT INTO settings (key, value, effective_from, set_by, note) VALUES
  ('mcp_enabled', 'false', 1796083200000, NULL, '#mcp-all-raanny MCP-5 · off until KOOL has tried it from Claude.ai');
