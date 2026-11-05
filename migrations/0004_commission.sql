-- R3: commission (docs/SPEC.md FR-R21–R29). The rules are in packages/commission-core; this holds their results.
-- Money is INTEGER satang, rates basis points, days TEXT 'YYYY-MM-DD' Asia/Bangkok, times INTEGER ms UTC.

-- FR-R25: rate bands, in force from a Bangkok day on. Never changed or back-dated: a new schedule is a new row.
CREATE TABLE tier_schedules (
  id             TEXT    PRIMARY KEY,
  effective_from TEXT    NOT NULL UNIQUE CHECK (length(effective_from) = 10),
  tiers          TEXT    NOT NULL CHECK (json_valid(tiers) AND json_type(tiers) = 'array'),
  min_satang     INTEGER NOT NULL CHECK (min_satang > 0),
  carry_days     INTEGER NOT NULL CHECK (carry_days BETWEEN 1 AND 365),
  created_by     TEXT,
  created_at     INTEGER NOT NULL,
  note           TEXT
) STRICT;

CREATE TRIGGER tier_schedules_no_update BEFORE UPDATE ON tier_schedules
BEGIN
  SELECT RAISE(ABORT, 'tier_schedules rows are never changed; add a new schedule');
END;

-- FR-R22–R24, R29: one close per partner and Bangkok day (pool, rate, result). Closing again changes nothing.
-- held_reason (FR-R27): large / first / dispute — calculated in full, paid only after a person releases it (R4).
CREATE TABLE commission_runs (
  id                TEXT    PRIMARY KEY,
  partner_id        TEXT    NOT NULL REFERENCES partners (id),
  close_date        TEXT    NOT NULL,
  schedule_id       TEXT    NOT NULL REFERENCES tier_schedules (id),
  pool_satang       INTEGER NOT NULL CHECK (pool_satang >= 0),
  rate_bp           INTEGER NOT NULL CHECK (rate_bp BETWEEN 0 AND 10000),
  commission_satang INTEGER NOT NULL CHECK (commission_satang >= 0),
  sales_paid        INTEGER NOT NULL DEFAULT 0,
  sales_expired     INTEGER NOT NULL DEFAULT 0,
  sales_carried     INTEGER NOT NULL DEFAULT 0,
  held_reason       TEXT    CHECK (held_reason IS NULL OR length(held_reason) <= 100),
  released_by       TEXT,
  released_at       INTEGER,
  created_at        INTEGER NOT NULL,
  UNIQUE (partner_id, close_date)
) STRICT;
CREATE INDEX commission_runs_date ON commission_runs (close_date);

-- What Raanny owes each partner: + commission, − clawback (FR-R26), payouts and adjustments later (R4, R5).
-- One entry per source row and kind, so repeating a job never books twice. Never changed or removed.
CREATE TABLE ledger_entries (
  id            TEXT    PRIMARY KEY,
  partner_id    TEXT    NOT NULL REFERENCES partners (id),
  kind          TEXT    NOT NULL CHECK (kind IN ('commission', 'clawback', 'adjustment', 'payout')),
  amount_satang INTEGER NOT NULL,
  entry_date    TEXT    NOT NULL,
  ref_table     TEXT    NOT NULL,
  ref_id        TEXT    NOT NULL,
  note          TEXT    CHECK (note IS NULL OR length(note) <= 300),
  created_by    TEXT,
  created_at    INTEGER NOT NULL,
  UNIQUE (kind, ref_table, ref_id),
  CHECK ((kind = 'commission' AND amount_satang > 0) OR (kind = 'clawback' AND amount_satang < 0) OR kind IN ('adjustment', 'payout'))
) STRICT;
CREATE INDEX ledger_entries_partner ON ledger_entries (partner_id, entry_date);

CREATE TRIGGER ledger_entries_no_update BEFORE UPDATE ON ledger_entries
BEGIN
  SELECT RAISE(ABORT, 'ledger_entries are never changed; add a correcting entry');
END;

CREATE TRIGGER ledger_entries_no_delete BEFORE DELETE ON ledger_entries
BEGIN
  SELECT RAISE(ABORT, 'ledger_entries are never removed; add a correcting entry');
END;

-- FR-R29: Bangkok days to close, strictly in order. A day is done when every partner with sales in its window has
-- a commission_runs row for it; the cron works through it a few partners at a time (Workers Free: 10 ms CPU).
CREATE TABLE close_days (
  day          TEXT    PRIMARY KEY CHECK (length(day) = 10),
  status       TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  partners     INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,
  done_at      INTEGER
) STRICT;

-- FR-R25: the first schedule, Kelvin 3 Nov 2569 (tiers in satang / basis points).
INSERT INTO tier_schedules (id, effective_from, tiers, min_satang, carry_days, created_by, created_at, note) VALUES
  ('ts_first', '2026-11-03', '[[100000,500],[250000,1000],[500000,1500],[750000,2000],[1000000,2500]]', 100000, 30, 'spec', 1793638800000,
   'FR-R25 ชุดแรก (Kelvin 3 พ.ย. 2569): 1,000 = 5% · 2,500 = 10% · 5,000 = 15% · 7,500 = 20% · 10,000 = 25%');
