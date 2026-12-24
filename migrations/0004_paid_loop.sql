-- 0004: the paid loop's tables — Google sign-in sessions and Waffo one-time orders.
CREATE TABLE IF NOT EXISTS users (
  sub TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  name TEXT,
  picture TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_sub TEXT NOT NULL REFERENCES users(sub),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_sub TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'waffo',
  provider_order_id TEXT,
  store_order_id TEXT,
  tier TEXT NOT NULL,
  period TEXT NOT NULL DEFAULT 'onetime',
  amount_usd REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  mode TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_sub, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_provider ON orders(provider_order_id) WHERE provider_order_id IS NOT NULL;
