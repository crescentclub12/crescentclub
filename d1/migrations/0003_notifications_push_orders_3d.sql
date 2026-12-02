-- Additive Shopify-style Command, Notifications, Push Subscriptions, Order Cancellation, and 3D Active Flag migration
-- Safe to apply onto existing crescentclub-db D1 production databases without dropping any tables or rows.

ALTER TABLE products ADD COLUMN active INTEGER NOT NULL DEFAULT 1;

ALTER TABLE orders ADD COLUMN cancelled_at TEXT;
ALTER TABLE orders ADD COLUMN cancelled_by TEXT;
ALTER TABLE orders ADD COLUMN cancellation_reason TEXT;
ALTER TABLE orders ADD COLUMN inventory_restored INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  created_at TEXT NOT NULL,
  target_role TEXT NOT NULL DEFAULT 'both',
  is_read_owner INTEGER NOT NULL DEFAULT 0,
  is_read_admin INTEGER NOT NULL DEFAULT 0,
  is_test INTEGER NOT NULL DEFAULT 0,
  order_id TEXT,
  order_number TEXT,
  subscriber_id TEXT,
  customer_label TEXT,
  target_section TEXT NOT NULL DEFAULT 'overview',
  metadata_json TEXT,
  dedupe_key TEXT UNIQUE
);

CREATE TABLE IF NOT EXISTS order_history (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  order_number TEXT NOT NULL,
  event_type TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  actor_email TEXT,
  details TEXT NOT NULL,
  metadata_json TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  user_email TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_error TEXT,
  last_sent_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_order_history_order ON order_history(order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_role ON push_subscriptions(role, enabled);
