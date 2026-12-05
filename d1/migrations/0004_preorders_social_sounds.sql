-- Additive Pre-Orders, Payment Rejection, Fulfillment Status, and Pre-Order Capacity Tracking migration
-- Safe to apply onto existing crescentclub-db D1 production databases without dropping or modifying existing rows.

ALTER TABLE products ADD COLUMN pre_order_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN pre_order_max INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN pre_order_reserved INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN pre_order_start_at TEXT;
ALTER TABLE products ADD COLUMN pre_order_end_at TEXT;
ALTER TABLE products ADD COLUMN pre_order_ship_date TEXT;
ALTER TABLE products ADD COLUMN pre_order_owner_locked INTEGER NOT NULL DEFAULT 0;

ALTER TABLE orders ADD COLUMN is_preorder INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN expected_shipping_date TEXT;
ALTER TABLE orders ADD COLUMN fulfillment_status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE orders ADD COLUMN transfer_reference TEXT;
ALTER TABLE orders ADD COLUMN payment_rejected_reason TEXT;
ALTER TABLE orders ADD COLUMN payment_rejected_at TEXT;
ALTER TABLE orders ADD COLUMN preorder_capacity_state TEXT NOT NULL DEFAULT 'none';

CREATE INDEX IF NOT EXISTS idx_orders_is_preorder ON orders(is_preorder, created_at DESC);
