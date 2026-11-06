-- M2 (brand-34, RAANNY-B3 approved by Kelvin 7 Nov 2569): Bisedd sends payment.succeeded / payment.refunded of other
-- programs (IC-12). A payment becomes a conversion (conversion_ref = payment_ref); a refund claws back in proportion.

-- how much of a conversion's amount has been refunded so far (partial refunds add up)
ALTER TABLE conversions ADD COLUMN refunded_satang INTEGER NOT NULL DEFAULT 0;

-- one row per refund (refund_ref) of a program payment, with the clawback it booked (0 when nothing was credited)
CREATE TABLE conversion_refunds (
  program_id      TEXT    NOT NULL REFERENCES programs (id),
  refund_ref      TEXT    NOT NULL CHECK (length(refund_ref) BETWEEN 1 AND 80),
  conversion_id   TEXT    NOT NULL REFERENCES conversions (id),
  amount_satang   INTEGER NOT NULL CHECK (amount_satang >= 0),
  clawback_satang INTEGER NOT NULL CHECK (clawback_satang >= 0),
  refunded_at     INTEGER NOT NULL,
  event_id        TEXT,
  created_at      INTEGER NOT NULL,
  PRIMARY KEY (program_id, refund_ref)
) STRICT;
CREATE INDEX conversion_refunds_conversion ON conversion_refunds (conversion_id);
