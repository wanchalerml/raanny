-- M1 multi-program base (docs/handover-brand.md section 7, brand-30; plan approved by Kelvin 6 Nov 2569 02:09).
-- Raanny becomes HASHBX's partner network: each seller is a "program" with its own rules. Bisedd is program 1 and
-- keeps working exactly as before: every existing row gets program_id 'bisedd' from the column DEFAULT.
-- Rule shapes (rule_json, packages/commission-core): {"type":"tiered"} = the daily ladder of tier_schedules ·
-- {"type":"percent","bp":…} · {"type":"fixed","amount_satang":…} — both with optional per, kinds, split, packages,
-- cap_month_satang, min_payout_satang. Secrets never live here: webhook_secret_ref names a Worker secret.

CREATE TABLE programs (
  id                 TEXT    PRIMARY KEY CHECK (length(id) BETWEEN 2 AND 40 AND id NOT GLOB '*[^a-z0-9-]*'),
  name               TEXT    NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  seller_name        TEXT    NOT NULL CHECK (length(seller_name) BETWEEN 1 AND 120),
  tagline            TEXT    CHECK (tagline IS NULL OR length(tagline) <= 200),
  owner_kind         TEXT    NOT NULL CHECK (owner_kind IN ('internal', 'external')),
  merchant_id        TEXT,
  landing_url        TEXT    NOT NULL CHECK (landing_url GLOB 'https://*' AND length(landing_url) <= 300),
  cta_label          TEXT    NOT NULL DEFAULT 'ไปที่หน้าผู้ขาย' CHECK (length(cta_label) BETWEEN 1 AND 40),
  source_kind        TEXT    NOT NULL CHECK (source_kind IN ('bisedd_webhook', 'webhook', 'manual')),
  rule_json          TEXT    NOT NULL CHECK (json_valid(rule_json)),
  attribution_days   INTEGER NOT NULL DEFAULT 30 CHECK (attribution_days BETWEEN 1 AND 365),
  bind_months        INTEGER CHECK (bind_months IS NULL OR bind_months BETWEEN 1 AND 120),
  -- days after a commission's day before it can be paid; NULL = the payout_hold_days setting (brand-06)
  hold_days          INTEGER CHECK (hold_days IS NULL OR hold_days BETWEEN 0 AND 180),
  terms_version      TEXT    NOT NULL CHECK (length(terms_version) BETWEEN 1 AND 30),
  webhook_secret_ref TEXT    CHECK (webhook_secret_ref IS NULL OR webhook_secret_ref GLOB 'PROGRAM_SECRET_[A-Z0-9_]*'),
  status             TEXT    NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused')),
  sort_order         INTEGER NOT NULL DEFAULT 100,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL
) STRICT;

-- A partner joins a program by accepting its terms; internal programs approve themselves for a verified partner.
CREATE TABLE program_enrollments (
  partner_id             TEXT    NOT NULL REFERENCES partners (id),
  program_id             TEXT    NOT NULL REFERENCES programs (id),
  status                 TEXT    NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'suspended')),
  accepted_terms_version TEXT    NOT NULL,
  accepted_at            INTEGER NOT NULL,
  approved_by            TEXT,
  approved_at            INTEGER,
  created_at             INTEGER NOT NULL,
  updated_at             INTEGER NOT NULL,
  PRIMARY KEY (partner_id, program_id)
) STRICT;
CREATE INDEX program_enrollments_program ON program_enrollments (program_id, status);

-- Who a customer of a (non-Bisedd) program belongs to, from its first conversion, until bound_until.
CREATE TABLE program_customers (
  program_id   TEXT    NOT NULL REFERENCES programs (id),
  customer_ref TEXT    NOT NULL CHECK (length(customer_ref) BETWEEN 1 AND 64),
  partner_id   TEXT    NOT NULL REFERENCES partners (id),
  via          TEXT    NOT NULL CHECK (via IN ('code', 'link', 'manual')),
  click_id     TEXT,
  first_at     INTEGER NOT NULL,
  bound_until  INTEGER,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (program_id, customer_ref)
) STRICT;
CREATE INDEX program_customers_partner ON program_customers (partner_id, program_id);

-- Partner API 2026-12 "conversion" (and manual confirmations at /admin/conversions). One row per conversion_ref;
-- commission goes to ledger_entries (ref_table 'conversions'); a reversal adds a clawback of the same amount.
CREATE TABLE conversions (
  id                TEXT    PRIMARY KEY,
  program_id        TEXT    NOT NULL REFERENCES programs (id),
  conversion_ref    TEXT    NOT NULL CHECK (length(conversion_ref) BETWEEN 1 AND 80),
  event_id          TEXT,
  partner_id        TEXT    REFERENCES partners (id),
  customer_ref      TEXT    CHECK (customer_ref IS NULL OR length(customer_ref) <= 64),
  kind              TEXT    NOT NULL CHECK (kind IN ('lead', 'signup', 'tutorial', 'order')),
  stage             TEXT    CHECK (stage IS NULL OR length(stage) <= 20),
  package           TEXT    CHECK (package IS NULL OR length(package) <= 20),
  amount_satang     INTEGER NOT NULL CHECK (amount_satang >= 0),
  commission_satang INTEGER NOT NULL DEFAULT 0 CHECK (commission_satang >= 0),
  status            TEXT    NOT NULL CHECK (status IN ('credited', 'zero', 'not_attributed', 'not_enrolled', 'program_inactive', 'reversed')),
  reason            TEXT    CHECK (reason IS NULL OR length(reason) <= 200),
  occurred_at       INTEGER NOT NULL,
  occurred_day      TEXT    NOT NULL CHECK (length(occurred_day) = 10),
  source            TEXT    NOT NULL CHECK (source IN ('webhook', 'manual')),
  created_by        TEXT,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  UNIQUE (program_id, conversion_ref)
) STRICT;
CREATE INDEX conversions_partner ON conversions (partner_id, program_id, occurred_day);

-- livemode=false events of the 2026-12 API: kept for the seller's test, never in the ledger.
CREATE TABLE test_events (
  event_id    TEXT    PRIMARY KEY CHECK (length(event_id) BETWEEN 1 AND 160),
  program_id  TEXT    NOT NULL,
  type        TEXT    NOT NULL CHECK (length(type) BETWEEN 1 AND 50),
  data        TEXT    NOT NULL CHECK (json_valid(data)),
  received_at INTEGER NOT NULL
) STRICT;

-- Every existing row belongs to Bisedd (program 1). No FK on an added column (SQLite forbids it with a default);
-- packages/db checks the program exists.
ALTER TABLE sales ADD COLUMN program_id TEXT NOT NULL DEFAULT 'bisedd';
ALTER TABLE ledger_entries ADD COLUMN program_id TEXT NOT NULL DEFAULT 'bisedd';
ALTER TABLE clicks ADD COLUMN program_id TEXT NOT NULL DEFAULT 'bisedd';
ALTER TABLE links ADD COLUMN program_id TEXT NOT NULL DEFAULT 'bisedd';
ALTER TABLE inbound_events ADD COLUMN program_id TEXT NOT NULL DEFAULT 'bisedd';
CREATE INDEX ledger_entries_program ON ledger_entries (partner_id, program_id, entry_date);
CREATE INDEX sales_program ON sales (partner_id, program_id, sale_date);
CREATE INDEX clicks_program ON clicks (partner_id, program_id, day);

-- Program 1 = Bisedd (active, the 3 Nov ladder) and the internal programs of the plan as drafts (rates from the
-- plan's table, Q3 defaults). Effective 2026-11-06 00:00 Bangkok (1793898000000).
INSERT INTO programs (id, name, seller_name, tagline, owner_kind, landing_url, cta_label, source_kind, rule_json, attribution_days, bind_months, hold_days, terms_version, webhook_secret_ref, status, sort_order, created_at, updated_at) VALUES
  ('bisedd', 'Bisedd', 'Bisedd (บริษัท แฮชบีเอ็กซ์ โกลบอล จำกัด)', 'ใบเสร็จ ใบกำกับภาษี และบัญชีอัตโนมัติ', 'internal', 'https://app.bisedd.com/login', 'ลองใช้ Bisedd ฟรี', 'bisedd_webhook', '{"type":"tiered"}', 30, NULL, NULL, '2026-11-draft', NULL, 'active', 1, 1793898000000, 1793898000000),
  ('cars-tokens', 'RRevX Cars — Token ประกาศรถ', 'บริษัท แฮชบีเอ็กซ์ โกลบอล จำกัด (rrevx.com)', 'ลงประกาศรถให้เช่า/ขาย ด้วย Token', 'internal', 'https://rrevx.com/owner?ref={code}&rclk={rclk}', 'ลงประกาศรถ', 'bisedd_webhook', '{"type":"percent","bp":2000,"min_payout_satang":10000}', 30, 12, NULL, '2026-12-draft', 'PROGRAM_SECRET_CARS_TOKENS', 'draft', 10, 1793898000000, 1793898000000),
  ('cars-rental', 'RRevX Cars — เช่ารถรายเดือน', 'บริษัท แฮชบีเอ็กซ์ โกลบอล จำกัด (rrevx.com)', 'เช่ารถรายเดือน', 'internal', 'https://rrevx.com/cars?ref={code}&rclk={rclk}', 'ดูรถเช่า', 'manual', '{"type":"fixed","amount_satang":50000,"per":"first_order"}', 30, NULL, NULL, '2026-12-draft', NULL, 'draft', 20, 1793898000000, 1793898000000),
  ('delivery', 'RRevX Delivery — ร้านค้า', 'บริษัท แฮชบีเอ็กซ์ โกลบอล จำกัด (rrevx.com)', 'ส่งของในเมืองสำหรับร้านค้า', 'internal', 'https://rrevx.com/send?ref={code}&rclk={rclk}', 'ใช้บริการส่งของ', 'bisedd_webhook', '{"type":"fixed","amount_satang":10000,"per":"first_order"}', 30, 6, NULL, '2026-12-draft', 'PROGRAM_SECRET_DELIVERY', 'draft', 30, 1793898000000, 1793898000000),
  ('tsf-stars', 'AaiixZ TSF — ดาว', 'บริษัท แฮชบีเอ็กซ์ โกลบอล จำกัด (aaiixz.com)', 'แพ็กดาวในเกม TSF', 'internal', 'https://aaiixz.com/TSF?ref={code}&rclk={rclk}', 'เล่น TSF', 'bisedd_webhook', '{"type":"percent","bp":1500}', 30, 6, NULL, '2026-12-draft', 'PROGRAM_SECRET_TSF_STARS', 'draft', 40, 1793898000000, 1793898000000),
  ('tsf-sponsor', 'AaiixZ TSF — สปอนเซอร์', 'บริษัท แฮชบีเอ็กซ์ โกลบอล จำกัด (aaiixz.com)', 'Token สปอนเซอร์สำหรับแบรนด์', 'internal', 'https://aaiixz.com/aaiixz/sponsor.html?ref={code}&rclk={rclk}', 'สนใจเป็นสปอนเซอร์', 'bisedd_webhook', '{"type":"percent","bp":1000,"per":"first_order"}', 30, NULL, NULL, '2026-12-draft', 'PROGRAM_SECRET_TSF_SPONSOR', 'draft', 50, 1793898000000, 1793898000000),
  ('dinotrak', 'DinoTrak', 'บริษัท แฮชบีเอ็กซ์ โกลบอล จำกัด (dinotrak.com)', 'เกมครอบครัว (10+)', 'internal', 'https://dinotrak.com/?ref={code}&rclk={rclk}', 'เล่น DinoTrak', 'webhook', '{"type":"fixed","amount_satang":2000,"kinds":["tutorial"],"cap_month_satang":100000}', 30, 6, NULL, '2026-12-draft', 'PROGRAM_SECRET_DINOTRAK', 'draft', 60, 1793898000000, 1793898000000),
  ('platform-build', 'Bisedd Build — รับทำแพลตฟอร์ม', 'บริษัท แฮชบีเอ็กซ์ โกลบอล จำกัด', 'รับทำแพลตฟอร์มขายสินค้า S / M / L', 'internal', 'https://bisedd.com/build?ref={code}&rclk={rclk}', 'ขอใบเสนอราคา', 'manual', '{"type":"fixed","packages":{"S":390000,"M":1490000,"L":4900000},"split":[{"stage":"deposit","bp":5000},{"stage":"delivery","bp":5000}]}', 90, NULL, NULL, '2026-12-draft', NULL, 'draft', 70, 1793898000000, 1793898000000);

-- every partner that exists today is in the Bisedd programme (they agreed to its terms when they joined)
INSERT INTO program_enrollments (partner_id, program_id, status, accepted_terms_version, accepted_at, approved_by, approved_at, created_at, updated_at)
  SELECT id, 'bisedd', 'approved', agreement_version, agreed_at, 'migration-0010', 1793898000000, 1793898000000, 1793898000000 FROM partners;
