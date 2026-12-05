-- Additive production hardening migration for existing crescentclub-db D1 instances.
-- Safe to run once after 0001_initial_schema.sql. Note: functions/api/[[path]].ts
-- also inspects PRAGMA table_info(orders) and applies these columns defensively if absent.

ALTER TABLE orders ADD COLUMN inventory_deducted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN updated_at TEXT;

CREATE INDEX IF NOT EXISTS idx_orders_number ON orders(order_number);
CREATE INDEX IF NOT EXISTS idx_delivery_schedules_due ON delivery_schedules(enabled, status, scheduled_at_iso);
