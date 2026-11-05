-- Kelvin 5 Nov 2569: "รูปหน้าสมุดไม่ต้องใช้" — a bank account no longer needs a photo of the passbook (FR-R07).
-- SQLite cannot drop NOT NULL in place, so the table is rebuilt with the same columns (book_file_id now optional).
-- payout_items keeps referring to partner_bank_accounts by name, so it points at the rebuilt table.
CREATE TABLE partner_bank_accounts_new (
  id             TEXT    PRIMARY KEY,
  partner_id     TEXT    NOT NULL REFERENCES partners (id),
  bank_code      TEXT    NOT NULL CHECK (length(bank_code) = 3 AND bank_code NOT GLOB '*[^0-9]*'),
  account_no_enc TEXT    NOT NULL,
  account_last4  TEXT    NOT NULL CHECK (length(account_last4) = 4),
  account_name   TEXT    NOT NULL CHECK (length(account_name) BETWEEN 2 AND 200),
  book_file_id   TEXT    REFERENCES files (id),
  status         TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'replaced')),
  submitted_at   INTEGER NOT NULL,
  reviewed_by    TEXT,
  reviewed_at    INTEGER,
  reject_reason  TEXT    CHECK (reject_reason IS NULL OR length(reject_reason) <= 300)
) STRICT;
INSERT INTO partner_bank_accounts_new SELECT * FROM partner_bank_accounts;
DROP TABLE partner_bank_accounts;
ALTER TABLE partner_bank_accounts_new RENAME TO partner_bank_accounts;
CREATE INDEX partner_bank_partner ON partner_bank_accounts (partner_id, submitted_at);
CREATE INDEX partner_bank_queue ON partner_bank_accounts (status, submitted_at);
