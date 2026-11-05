-- R4 part 1: identity and bank account checks (docs/SPEC.md FR-R05–R09; docs/SPEC-D1.md FR-R63, FR-R64).
-- Payouts (FR-R30–R37, IC-05/06) come in the next migration.
-- National ID / tax ID and bank account numbers are stored encrypted (AES-256-GCM, RAANNY_DATA_KEY, with the key
-- version in the value) plus an HMAC of the tax ID (RAANNY_TAXID_HMAC_KEY, same as Bisedd's payer_tax_id_hash) and
-- the last 4 digits for display. Nothing here holds a number in plain text.

-- FR-R63: documents in the private R2 bucket, read only through raanny-api after an access check (audited).
CREATE TABLE files (
  id           TEXT    PRIMARY KEY,
  partner_id   TEXT    NOT NULL REFERENCES partners (id),
  purpose      TEXT    NOT NULL CHECK (purpose IN ('id_card', 'selfie', 'company_cert', 'director_id', 'bank_book')),
  r2_key       TEXT    NOT NULL UNIQUE,
  content_type TEXT    NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'application/pdf')),
  size_bytes   INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 5242880),
  created_at   INTEGER NOT NULL
) STRICT;
CREATE INDEX files_partner ON files (partner_id, purpose);

-- FR-R05/R06: one row per submission; a new submission replaces the previous one (kept as history).
CREATE TABLE partner_kyc (
  id             TEXT    PRIMARY KEY,
  partner_id     TEXT    NOT NULL REFERENCES partners (id),
  type           TEXT    NOT NULL CHECK (type IN ('individual', 'juristic')),
  legal_name     TEXT    NOT NULL CHECK (length(legal_name) BETWEEN 2 AND 200),
  tax_id_enc     TEXT    NOT NULL,
  tax_id_hash    TEXT    NOT NULL CHECK (length(tax_id_hash) = 64),
  tax_id_last4   TEXT    NOT NULL CHECK (length(tax_id_last4) = 4),
  branch_code    TEXT    CHECK (branch_code IS NULL OR (length(branch_code) = 5 AND branch_code NOT GLOB '*[^0-9]*')),
  address        TEXT    NOT NULL CHECK (length(address) BETWEEN 10 AND 500),
  vat_registered INTEGER NOT NULL DEFAULT 0 CHECK (vat_registered IN (0, 1)),
  file_ids       TEXT    NOT NULL CHECK (json_valid(file_ids) AND json_type(file_ids) = 'array'),
  status         TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'replaced')),
  submitted_at   INTEGER NOT NULL,
  reviewed_by    TEXT,
  reviewed_at    INTEGER,
  reject_reason  TEXT    CHECK (reject_reason IS NULL OR length(reject_reason) <= 300),
  CHECK ((type = 'juristic') = (branch_code IS NOT NULL))
) STRICT;
CREATE INDEX partner_kyc_partner ON partner_kyc (partner_id, submitted_at);
CREATE INDEX partner_kyc_queue ON partner_kyc (status, submitted_at);
CREATE INDEX partner_kyc_tax ON partner_kyc (tax_id_hash);

-- FR-R07/R08: bank accounts. A new account waits for review; payouts pause until it is approved.
CREATE TABLE partner_bank_accounts (
  id             TEXT    PRIMARY KEY,
  partner_id     TEXT    NOT NULL REFERENCES partners (id),
  bank_code      TEXT    NOT NULL CHECK (length(bank_code) = 3 AND bank_code NOT GLOB '*[^0-9]*'),
  account_no_enc TEXT    NOT NULL,
  account_last4  TEXT    NOT NULL CHECK (length(account_last4) = 4),
  account_name   TEXT    NOT NULL CHECK (length(account_name) BETWEEN 2 AND 200),
  book_file_id   TEXT    NOT NULL REFERENCES files (id),
  status         TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'replaced')),
  submitted_at   INTEGER NOT NULL,
  reviewed_by    TEXT,
  reviewed_at    INTEGER,
  reject_reason  TEXT    CHECK (reject_reason IS NULL OR length(reject_reason) <= 300)
) STRICT;
CREATE INDEX partner_bank_partner ON partner_bank_accounts (partner_id, submitted_at);
CREATE INDEX partner_bank_queue ON partner_bank_accounts (status, submitted_at);

ALTER TABLE partners ADD COLUMN verified_at INTEGER;
