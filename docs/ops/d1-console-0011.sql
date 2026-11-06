ALTER TABLE conversions ADD COLUMN refunded_satang INTEGER NOT NULL DEFAULT 0;
CREATE TABLE conversion_refunds ( program_id TEXT NOT NULL REFERENCES programs (id), refund_ref TEXT NOT NULL CHECK (length(refund_ref) BETWEEN 1 AND 80), conversion_id TEXT NOT NULL REFERENCES conversions (id), amount_satang INTEGER NOT NULL CHECK (amount_satang >= 0), clawback_satang INTEGER NOT NULL CHECK (clawback_satang >= 0), refunded_at INTEGER NOT NULL, event_id TEXT, created_at INTEGER NOT NULL, PRIMARY KEY (program_id, refund_ref) ) STRICT;
CREATE INDEX conversion_refunds_conversion ON conversion_refunds (conversion_id);
INSERT INTO d1_migrations (name, applied_at) VALUES ('0011_program_payments.sql', CURRENT_TIMESTAMP);
