CREATE TABLE IF NOT EXISTS izx_orders (
  order_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  amount_xof INTEGER NOT NULL,
  amount_usdt REAL NOT NULL,
  network TEXT,
  provider_payment_id TEXT UNIQUE,
  provider_product_id TEXT,
  pay_address TEXT,
  pay_amount TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS izx_orders_email_idx ON izx_orders(email);
CREATE TABLE IF NOT EXISTS izx_pro_memberships (
  email TEXT PRIMARY KEY,
  phone TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  method TEXT NOT NULL,
  started_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  email_sent INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS izx_webhook_deliveries (
  delivery_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  received_at TEXT NOT NULL
);
