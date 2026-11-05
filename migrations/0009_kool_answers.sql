-- Answers to brand-06/07/14/15/24 (KOOL for Kelvin, 5 Nov 2569 — Kelvin may overrule; every value is a setting).
-- brand-06: commission waits 30 days before it can be paid (refunds mostly come in that time) · a balance below zero
--           for more than 90 days is flagged to the admin, never collected.
-- brand-07: a customer stays with the partner 12 months from the first purchase (24 months for accounting offices
--           waits on Q-R4-1: there is no partner kind for them yet).
-- brand-14: VAT-registered partners are paid commission + VAT 7% (priced by Bisedd, IC-05) and send RREVX a tax
--           invoice before the transfer is recorded · they attach ภ.พ.20 when they say they are registered.
-- brand-15: at least 500 baht per transfer (below that the balance waits).
-- brand-24: a partner younger than 7 days is held at ≥ 10,000 baht alone (no average yet).
-- Effective 2026-11-06 00:00 Bangkok (1793898000000).

INSERT INTO settings (key, value, effective_from, note) VALUES
  ('payout_hold_days', '30', 1793898000000, 'brand-06 · commission is payable this many days after its close day (adjustments at once)'),
  ('min_payout_satang', '50000', 1793898000000, 'brand-15 · 500 baht · below this the balance waits for the next run'),
  ('negative_alert_days', '90', 1793898000000, 'brand-06 · flag a balance that stays below zero this long (no collection)'),
  ('bind_months', '12', 1793898000000, 'brand-07 · 12 months from the first purchase (customers bound before keep their end)'),
  ('anomaly_hold', '{"min_satang":1000000,"multiple":5,"lookback_days":30,"new_partner_days":7}', 1793898000000, 'FR-R27 + brand-24 · younger than new_partner_days: min_satang alone');

-- brand-14: two more kinds of document (ภ.พ.20 and the partner's tax invoice). SQLite cannot change a CHECK in place,
-- so files is rebuilt with the same columns: copied aside, dropped, made again under its own name and filled
-- (foreign keys deferred, so partner_bank_accounts.book_file_id is checked against the new table at commit).
PRAGMA defer_foreign_keys = on;
CREATE TABLE files_copy AS SELECT * FROM files;
DROP TABLE files;
CREATE TABLE files (
  id           TEXT    PRIMARY KEY,
  partner_id   TEXT    NOT NULL REFERENCES partners (id),
  purpose      TEXT    NOT NULL CHECK (purpose IN ('id_card', 'selfie', 'company_cert', 'director_id', 'bank_book', 'vat_cert', 'tax_invoice')),
  r2_key       TEXT    NOT NULL UNIQUE,
  content_type TEXT    NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'application/pdf')),
  size_bytes   INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 5242880),
  created_at   INTEGER NOT NULL
) STRICT;
INSERT INTO files (id, partner_id, purpose, r2_key, content_type, size_bytes, created_at)
  SELECT id, partner_id, purpose, r2_key, content_type, size_bytes, created_at FROM files_copy;
DROP TABLE files_copy;
CREATE INDEX files_partner ON files (partner_id, purpose);

-- brand-14: the partner's tax invoice for a line that includes VAT (number, date, file) — needed before "paid".
ALTER TABLE payout_items ADD COLUMN tax_invoice_no TEXT CHECK (tax_invoice_no IS NULL OR length(tax_invoice_no) BETWEEN 1 AND 40);
ALTER TABLE payout_items ADD COLUMN tax_invoice_date TEXT CHECK (tax_invoice_date IS NULL OR length(tax_invoice_date) = 10);
ALTER TABLE payout_items ADD COLUMN tax_invoice_file_id TEXT REFERENCES files (id);
ALTER TABLE payout_items ADD COLUMN tax_invoice_at INTEGER;
