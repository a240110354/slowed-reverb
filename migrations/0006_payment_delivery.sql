-- 0006_payment_delivery — auditable delivery evidence for the paid loop.
-- One row per processed provider payment event: the environment mode
-- (test = preview, live = production) keeps test deliveries and real orders
-- distinguishable, and the unique event id makes redeliveries, retries and
-- concurrency idempotent and queryable. Additive only: existing orders,
-- users and sessions tables are untouched.
CREATE TABLE IF NOT EXISTS payment_events (
  event_id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'waffo',
  mode TEXT NOT NULL,
  event_type TEXT,
  outcome TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_payment_events_order ON payment_events(order_id, created_at);
