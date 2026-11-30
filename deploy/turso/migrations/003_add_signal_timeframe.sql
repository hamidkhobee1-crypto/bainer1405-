-- Run once on existing Turso databases before deploying v3.0.0.
ALTER TABLE signal_records ADD COLUMN tf TEXT NOT NULL DEFAULT '5m' CHECK (tf IN ('5m', '15m'));
