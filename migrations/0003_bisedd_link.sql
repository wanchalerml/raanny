-- R2: connect to Bisedd (docs/SPEC.md IC-02–IC-04, FR-R19–R20, FR-R40–R42, FR-R56; docs/SPEC-D1.md FR-R60–R62).
-- Bisedd's side is wanchalerml/bisedd#150 (migration 0086 there). Field names follow its event objects.
-- Money is INTEGER satang, times INTEGER ms UTC, days TEXT 'YYYY-MM-DD' in Asia/Bangkok.

-- FR-R62: every signed event from Bisedd, written once by its id, processed by the next cron run.
-- Rows made by the nightly check (IC-04) use the id 'reconcile:<payment_ref|refund_ref>'.
CREATE TABLE inbound_events (
  event_id        TEXT    PRIMARY KEY CHECK (length(event_id) BETWEEN 1 AND 120),
  type            TEXT    NOT NULL CHECK (length(type) BETWEEN 1 AND 50),
  api_version     TEXT    NOT NULL CHECK (length(api_version) <= 20),
  created_at      INTEGER NOT NULL,
  data            TEXT    NOT NULL CHECK (json_valid(data)),
  source          TEXT    NOT NULL CHECK (source IN ('webhook', 'reconcile')),
  received_at     INTEGER NOT NULL,
  status          TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'ignored', 'failed')),
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL,
  processed_at    INTEGER,
  result          TEXT    CHECK (result IS NULL OR length(result) <= 500)
) STRICT;
CREATE INDEX inbound_events_due ON inbound_events (status, next_attempt_at);

-- A business on Bisedd that signed up with a partner code (IC-01, IC-03 referral.*). Raanny only ever knows the
-- opaque customer_ref (IC-07). partner_id is NULL when the code is not one of ours.
CREATE TABLE customers (
  customer_ref   TEXT    PRIMARY KEY CHECK (customer_ref GLOB 'cus_*' AND length(customer_ref) <= 64),
  partner_id     TEXT    REFERENCES partners (id),
  code           TEXT    NOT NULL CHECK (length(code) <= 32),
  via            TEXT    NOT NULL CHECK (via IN ('link', 'code')),
  click_id       TEXT    REFERENCES clicks (id) ON DELETE SET NULL,
  link_id        TEXT,
  signed_up_at   INTEGER NOT NULL,
  signup_day     TEXT    NOT NULL,
  first_paid_at  INTEGER,
  bound_until    INTEGER,
  is_self        INTEGER NOT NULL DEFAULT 0 CHECK (is_self IN (0, 1)),
  self_marked_by TEXT    CHECK (self_marked_by IS NULL OR self_marked_by IN ('partner', 'tax_id', 'staff')),
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
) STRICT;
CREATE INDEX customers_partner ON customers (partner_id, signup_day);

-- A Token purchase of a referred business (payment.succeeded). amount_satang = amount_ex_vat_satang, which is the
-- tax invoice subtotal: already after the discount, before VAT (FR-R21).
-- status: unattributed (business not known yet) → pooled → commissioned | expired (R3); refunded = fully refunded
-- before any commission.
CREATE TABLE sales (
  id                TEXT    PRIMARY KEY,
  payment_ref       TEXT    NOT NULL UNIQUE CHECK (payment_ref GLOB 'py_*' AND length(payment_ref) <= 64),
  customer_ref      TEXT    NOT NULL CHECK (length(customer_ref) <= 64),
  partner_id        TEXT    REFERENCES partners (id),
  paid_at           INTEGER NOT NULL,
  sale_date         TEXT    NOT NULL,
  amount_satang     INTEGER NOT NULL CHECK (amount_satang >= 0),
  vat_satang        INTEGER NOT NULL CHECK (vat_satang >= 0),
  discount_satang   INTEGER NOT NULL DEFAULT 0 CHECK (discount_satang >= 0),
  refunded_satang   INTEGER NOT NULL DEFAULT 0 CHECK (refunded_satang >= 0 AND refunded_satang <= amount_satang),
  channel           TEXT    NOT NULL CHECK (channel IN ('card', 'promptpay', 'bank_transfer')),
  pack_code         TEXT    CHECK (pack_code IS NULL OR length(pack_code) <= 40),
  is_auto_topup     INTEGER NOT NULL DEFAULT 0 CHECK (is_auto_topup IN (0, 1)),
  invoice_no        TEXT    CHECK (invoice_no IS NULL OR length(invoice_no) <= 40),
  payer_tax_id_hash TEXT    CHECK (payer_tax_id_hash IS NULL OR length(payer_tax_id_hash) = 64),
  livemode          INTEGER NOT NULL CHECK (livemode IN (0, 1)),
  dispute_status    TEXT    CHECK (dispute_status IS NULL OR dispute_status IN ('open', 'won', 'lost')),
  status            TEXT    NOT NULL CHECK (status IN ('unattributed', 'pooled', 'commissioned', 'expired', 'refunded', 'void')),
  commission_run_id TEXT,
  source            TEXT    NOT NULL CHECK (source IN ('webhook', 'reconcile')),
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
) STRICT;
CREATE INDEX sales_partner_date ON sales (partner_id, sale_date);
CREATE INDEX sales_customer ON sales (customer_ref);
CREATE INDEX sales_date ON sales (sale_date);

-- payment.refunded: a refund or a lost dispute, before VAT in the proportion of its tax invoice.
CREATE TABLE refunds (
  id            TEXT    PRIMARY KEY,
  refund_ref    TEXT    NOT NULL UNIQUE CHECK (refund_ref GLOB 'rf_*' AND length(refund_ref) <= 64),
  sale_id       TEXT    NOT NULL REFERENCES sales (id),
  payment_ref   TEXT    NOT NULL,
  partner_id    TEXT    REFERENCES partners (id),
  amount_satang INTEGER NOT NULL CHECK (amount_satang > 0),
  kind          TEXT    NOT NULL CHECK (kind IN ('refund', 'chargeback')),
  refunded_at   INTEGER NOT NULL,
  refund_date   TEXT    NOT NULL,
  livemode      INTEGER NOT NULL CHECK (livemode IN (0, 1)),
  source        TEXT    NOT NULL CHECK (source IN ('webhook', 'reconcile')),
  created_at    INTEGER NOT NULL
) STRICT;
CREATE INDEX refunds_sale ON refunds (sale_id);
CREATE INDEX refunds_partner_date ON refunds (partner_id, refund_date);

-- FR-R56: the nightly comparison with Bisedd's own lists (IC-04), one row per Bangkok day and run.
CREATE TABLE reconcile_runs (
  id              INTEGER PRIMARY KEY,
  day             TEXT    NOT NULL,
  at              INTEGER NOT NULL,
  status          TEXT    NOT NULL CHECK (status IN ('ok', 'mismatch', 'error')),
  remote_payments INTEGER NOT NULL DEFAULT 0,
  remote_refunds  INTEGER NOT NULL DEFAULT 0,
  added           INTEGER NOT NULL DEFAULT 0,
  detail          TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(detail))
) STRICT;
CREATE INDEX reconcile_runs_day ON reconcile_runs (day, at);

-- Sales made with Stripe test keys (livemode = 0) only reach Raanny while Bisedd's include_test is on. They are kept
-- but left out of statistics and commission unless this is true (for testing with Kelvin before going live).
INSERT INTO settings (key, value, effective_from, note) VALUES
  ('count_test_sales', 'false', 1793638800000, 'R2 · true only while testing with Bisedd test-mode purchases');
