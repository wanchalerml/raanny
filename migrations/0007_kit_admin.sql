-- R5: media kit, scripts and admin tools (docs/SPEC.md FR-R43–R48).
-- Scripts and files reach partners only after an admin publishes them; seeded scripts below are DRAFTS for Kelvin
-- to check (no income promises, the paid-partnership line in every script, no feature Bisedd does not have).

-- FR-R43: files admins upload (logo, screenshots from the demo organization, B-roll, cover frames, brand guide).
CREATE TABLE kit_assets (
  id           TEXT    PRIMARY KEY,
  kind         TEXT    NOT NULL CHECK (kind IN ('logo', 'screenshot', 'broll_vertical', 'broll_horizontal', 'cover', 'guide', 'other')),
  title        TEXT    NOT NULL CHECK (length(title) BETWEEN 2 AND 120),
  r2_key       TEXT    NOT NULL UNIQUE,
  content_type TEXT    NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/svg+xml', 'application/pdf', 'video/mp4')),
  size_bytes   INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 104857600),
  status       TEXT    NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  created_by   TEXT,
  published_by TEXT,
  published_at INTEGER,
  created_at   INTEGER NOT NULL
) STRICT;
CREATE INDEX kit_assets_status ON kit_assets (status, kind);

-- FR-R43: reviewed scripts by audience and length, copied by partners.
CREATE TABLE scripts (
  id           TEXT    PRIMARY KEY,
  audience     TEXT    NOT NULL CHECK (audience IN ('online_shop', 'freelance', 'accounting_office', 'new_business')),
  length       TEXT    NOT NULL CHECK (length IN ('15s', '60s', '10m')),
  title        TEXT    NOT NULL CHECK (length(title) BETWEEN 2 AND 120),
  body         TEXT    NOT NULL CHECK (length(body) BETWEEN 20 AND 6000),
  status       TEXT    NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  created_by   TEXT,
  published_by TEXT,
  published_at INTEGER,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
) STRICT;
CREATE INDEX scripts_status ON scripts (status, audience, length);

-- FR-R46: rule breaches and what was decided (ask to fix / suspend / restore), always with a reason.
CREATE TABLE violations (
  id         TEXT    PRIMARY KEY,
  partner_id TEXT    NOT NULL REFERENCES partners (id),
  url        TEXT    CHECK (url IS NULL OR (length(url) <= 500 AND url GLOB 'https://*')),
  rule       TEXT    NOT NULL CHECK (rule IN ('keyword_ads', 'spam', 'fake_review', 'impersonation', 'income_claim', 'false_feature', 'no_disclosure', 'other')),
  action     TEXT    NOT NULL CHECK (action IN ('fix_requested', 'suspended', 'restored')),
  note       TEXT    NOT NULL CHECK (length(note) BETWEEN 3 AND 500),
  decided_by TEXT,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX violations_partner ON violations (partner_id, created_at);

ALTER TABLE partners ADD COLUMN suspended_reason TEXT;

INSERT INTO scripts (id, audience, length, title, body, created_by, created_at, updated_at) VALUES
  ('sc_draft_shop_15', 'online_shop', '15s', 'ร้านออนไลน์ · ใบกำกับภาษีจากยอด Stripe',
   'ขายของออนไลน์ รับเงินผ่าน Stripe แล้วต้องทำใบกำกับภาษีเองทีละใบไหมครับ' || char(10) || 'ผมใช้ Bisedd ดึงยอดจาก Stripe มาออกใบเสร็จ/ใบกำกับภาษีให้อัตโนมัติ ลองในองค์กรตัวอย่างได้ฟรีก่อน' || char(10) || 'ลิงก์ในคลิปนี้เป็นลิงก์พาร์ทเนอร์ ผมได้ค่าตอบแทนถ้ามีการซื้อ',
   'draft-by-chat', 1793638800000, 1793638800000),
  ('sc_draft_shop_60', 'online_shop', '60s', 'ร้านออนไลน์ · ปิดเดือนภาษีขายเร็วขึ้น',
   '[เปิด] ทุกสิ้นเดือน ร้านที่จด VAT ต้องรวบรวมยอดขายทำรายงานภาษีขาย' || char(10) || '[ปัญหา] ถ้ารับเงินผ่าน Stripe ต้องนั่งเทียบยอดกับใบกำกับทีละรายการ' || char(10) || '[สาธิต — ถ่ายจากองค์กรตัวอย่างเท่านั้น] เชื่อม Stripe → ระบบออกใบเสร็จ/ใบกำกับภาษีให้แต่ละยอด → ดูรายงานภาษีขายของเดือน' || char(10) || '[ปิด] ลองเองได้ในองค์กรตัวอย่างของ Bisedd ไม่ต้องใช้ข้อมูลจริง · ลิงก์ในคลิปเป็นลิงก์พาร์ทเนอร์ ผมได้ค่าตอบแทนเมื่อมีการซื้อ · ใช้ได้กับแบบไหน ตรวจกับผู้ทำบัญชีของคุณอีกครั้ง',
   'draft-by-chat', 1793638800000, 1793638800000),
  ('sc_draft_free_15', 'freelance', '15s', 'ฟรีแลนซ์ · ส่งใบเสร็จให้ลูกค้าต่างประเทศ',
   'รับงานต่างประเทศ เก็บเงินผ่าน Stripe แล้วลูกค้าขอใบเสร็จทุกครั้ง?' || char(10) || 'Bisedd ออกใบเสร็จจากยอด Stripe ให้เอง ส่งอีเมลให้ลูกค้าได้ ลองฟรีก่อนในองค์กรตัวอย่าง' || char(10) || '(ลิงก์พาร์ทเนอร์ — ผมได้ค่าตอบแทนเมื่อมีการซื้อ)',
   'draft-by-chat', 1793638800000, 1793638800000),
  ('sc_draft_acc_60', 'accounting_office', '60s', 'สำนักงานบัญชี · ลูกค้าที่ขายผ่าน Stripe',
   '[เปิด] สำนักงานบัญชีที่มีลูกค้าขายผ่าน Stripe มักได้ไฟล์ยอดขายมาไม่ครบ' || char(10) || '[สาธิต — องค์กรตัวอย่าง] ลูกค้าเชื่อม Stripe กับ Bisedd → ใบเสร็จ/ใบกำกับภาษีออกตามยอดจริง → สำนักงานเปิดดูรายงานภาษีขายและส่งออกไฟล์ได้' || char(10) || '[ปิด] ไม่ได้แทนงานของผู้ทำบัญชี แต่ช่วยให้เอกสารครบ · ลิงก์ในคลิปเป็นลิงก์พาร์ทเนอร์ ผมได้ค่าตอบแทนเมื่อมีการซื้อ',
   'draft-by-chat', 1793638800000, 1793638800000);
