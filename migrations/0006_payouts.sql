-- R4 part 2: pay runs (docs/SPEC.md FR-R30–R37, IC-05, IC-06). Kelvin 5 Nov 2569: every payout rule is Raanny's;
-- Bisedd only books the expense in RREVX, withholds tax and issues the 50 ทวิ for what Raanny sends (IC-05/06).
-- Until Kelvin answers Q8, VAT-registered partners are left out of pay runs (their balance waits).

-- One pay run per Bangkok pay day. draft → priced (Bisedd answered IC-05) → approved (a payout approver, FR-R33)
-- → done (every item paid / failed / void) · cancelled before approval.
CREATE TABLE payout_batches (
  id           TEXT    PRIMARY KEY,
  pay_date     TEXT    NOT NULL UNIQUE CHECK (length(pay_date) = 10),
  status       TEXT    NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'priced', 'approved', 'done', 'cancelled')),
  gross_satang INTEGER NOT NULL DEFAULT 0 CHECK (gross_satang >= 0),
  wht_satang   INTEGER NOT NULL DEFAULT 0 CHECK (wht_satang >= 0),
  vat_satang   INTEGER NOT NULL DEFAULT 0 CHECK (vat_satang >= 0),
  net_satang   INTEGER NOT NULL DEFAULT 0 CHECK (net_satang >= 0),
  price_error  TEXT    CHECK (price_error IS NULL OR length(price_error) <= 300),
  priced_at    INTEGER,
  approved_by  TEXT,
  approved_at  INTEGER,
  created_at   INTEGER NOT NULL
) STRICT;

-- One line per partner and run. The payee is a snapshot (no tax ID in plain text: it is decrypted only to send IC-05).
-- paid → a 'payout' ledger entry of −gross (the partner earned gross; the tax is paid to the Revenue Department).
CREATE TABLE payout_items (
  id              TEXT    PRIMARY KEY,
  batch_id        TEXT    NOT NULL REFERENCES payout_batches (id),
  partner_id      TEXT    NOT NULL REFERENCES partners (id),
  kyc_id          TEXT    NOT NULL REFERENCES partner_kyc (id),
  bank_account_id TEXT    NOT NULL REFERENCES partner_bank_accounts (id),
  payee_name      TEXT    NOT NULL,
  payee_type      TEXT    NOT NULL CHECK (payee_type IN ('individual', 'juristic')),
  gross_satang    INTEGER NOT NULL CHECK (gross_satang > 0),
  wht_rate_bp     INTEGER CHECK (wht_rate_bp IS NULL OR wht_rate_bp BETWEEN 0 AND 10000),
  wht_satang      INTEGER CHECK (wht_satang IS NULL OR wht_satang >= 0),
  vat_satang      INTEGER CHECK (vat_satang IS NULL OR vat_satang >= 0),
  net_satang      INTEGER CHECK (net_satang IS NULL OR net_satang >= 0),
  expense_ref     TEXT    CHECK (expense_ref IS NULL OR length(expense_ref) <= 64),
  status          TEXT    NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'priced', 'approved', 'paid', 'failed', 'void')),
  paid_at         INTEGER,
  bank_ref        TEXT    CHECK (bank_ref IS NULL OR length(bank_ref) <= 64),
  -- IC-06: Bisedd is told about a payment / a void by the cron, retried until it answers
  bisedd_sync     TEXT    CHECK (bisedd_sync IS NULL OR bisedd_sync IN ('paid_pending', 'void_pending', 'done')),
  sync_error      TEXT    CHECK (sync_error IS NULL OR length(sync_error) <= 300),
  wht_cert_no     TEXT    CHECK (wht_cert_no IS NULL OR length(wht_cert_no) <= 64),
  wht_issued_at   INTEGER,
  wht_pdf_url     TEXT    CHECK (wht_pdf_url IS NULL OR length(wht_pdf_url) <= 1000),
  failed_reason   TEXT    CHECK (failed_reason IS NULL OR length(failed_reason) <= 300),
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  UNIQUE (batch_id, partner_id),
  CHECK (status NOT IN ('priced', 'approved', 'paid') OR (net_satang IS NOT NULL AND wht_satang IS NOT NULL AND expense_ref IS NOT NULL))
) STRICT;
CREATE INDEX payout_items_partner ON payout_items (partner_id, status);
CREATE INDEX payout_items_sync ON payout_items (bisedd_sync);
