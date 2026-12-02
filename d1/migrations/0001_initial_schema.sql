-- CRESCENT CLUB® Cloudflare D1 Initial Database Migration
-- Version: 0001_initial_schema.sql

-- 1. Store Settings (Brand, Announcements, Discounts, Boutique config)
CREATE TABLE IF NOT EXISTS club_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 2. Products Catalog
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  image_url TEXT NOT NULL,
  back_image_url TEXT,
  gallery_json TEXT NOT NULL DEFAULT '[]',
  price REAL NOT NULL,
  on_sale INTEGER NOT NULL DEFAULT 0,
  old_price REAL NOT NULL DEFAULT 0,
  sale_price REAL NOT NULL DEFAULT 0,
  sizes_json TEXT NOT NULL DEFAULT '["S","M","L","XL"]',
  stock INTEGER NOT NULL DEFAULT 0,
  featured INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 3. Early Access Subscribers (VIP registration & approval list)
CREATE TABLE IF NOT EXISTS subscribers (
  id TEXT PRIMARY KEY,
  contact TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL DEFAULT 'email',
  country_code TEXT,
  country_name TEXT,
  dial_code TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  code_sent INTEGER NOT NULL DEFAULT 0,
  sent_code TEXT,
  last_sent_at TEXT,
  email_status TEXT NOT NULL DEFAULT 'not_sent',
  resend_message TEXT
);

-- 4. Customer Orders (NardoPay and WhatsApp)
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  order_number TEXT NOT NULL UNIQUE,
  customer_name TEXT NOT NULL,
  customer_email TEXT,
  phone TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT 'Morocco',
  country_code TEXT NOT NULL DEFAULT 'MA',
  dial_code TEXT NOT NULL DEFAULT '+212',
  city TEXT NOT NULL,
  state_region TEXT,
  postal_code TEXT,
  address TEXT NOT NULL,
  items_json TEXT NOT NULL,
  subtotal REAL NOT NULL DEFAULT 0,
  shipping_fee REAL NOT NULL DEFAULT 0,
  discount_amount REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'MAD',
  payment_method TEXT NOT NULL DEFAULT 'nardo_pay',
  payment_status TEXT NOT NULL DEFAULT 'pending_verification',
  payment_verified_at TEXT,
  payment_reference TEXT,
  customer_receipt_status TEXT NOT NULL DEFAULT 'not_sent',
  customer_receipt_error TEXT,
  owner_receipt_status TEXT NOT NULL DEFAULT 'not_sent',
  owner_receipt_error TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL
);

-- 5. Early Access Passwords
CREATE TABLE IF NOT EXISTS access_passwords (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  usage_count INTEGER NOT NULL DEFAULT 0
);

-- 6. Scheduled Early Access Password Deliveries
CREATE TABLE IF NOT EXISTS delivery_schedules (
  id TEXT PRIMARY KEY,
  launch_name TEXT NOT NULL,
  passcode TEXT NOT NULL,
  scheduled_date TEXT NOT NULL,
  scheduled_time TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Africa/Casablanca',
  scheduled_at_iso TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  target_mode TEXT NOT NULL DEFAULT 'all_approved',
  selected_subscriber_ids_json TEXT NOT NULL DEFAULT '[]',
  email_subject TEXT NOT NULL,
  email_message TEXT NOT NULL,
  from_email TEXT NOT NULL,
  brand_name TEXT NOT NULL,
  brand_tagline TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled',
  selected_count INTEGER NOT NULL DEFAULT 0,
  sent_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  recipients_json TEXT NOT NULL DEFAULT '[]',
  last_run_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 7. System Test Center Orders (Isolated from real order history)
CREATE TABLE IF NOT EXISTS test_orders (
  id TEXT PRIMARY KEY,
  order_number TEXT NOT NULL UNIQUE,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  phone TEXT NOT NULL,
  items_json TEXT NOT NULL,
  total REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'MAD',
  payment_method TEXT NOT NULL DEFAULT 'test',
  payment_status TEXT NOT NULL DEFAULT 'test_verified',
  notes TEXT,
  created_at TEXT NOT NULL
);

-- Indexes for high-performance lookup
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_subscribers_created ON subscribers(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_delivery_schedules_due ON delivery_schedules(enabled, status, scheduled_at_iso);
