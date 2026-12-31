-- Payment orders: unique merchant reference (created here before the buyer is
-- sent to the provider, carried on the checkout session and echoed back), the
-- provider checkout session id bound to the order before redirect, the last
-- refund id (refund callbacks are deduped by it) and the date a period-based
-- tier expires.
ALTER TABLE orders ADD COLUMN merchant_ref TEXT;
ALTER TABLE orders ADD COLUMN checkout_session_id TEXT;
ALTER TABLE orders ADD COLUMN refund_id TEXT;
ALTER TABLE orders ADD COLUMN expires_at TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_merchant_ref ON orders(merchant_ref) WHERE merchant_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_provider_order ON orders(provider_order_id) WHERE provider_order_id IS NOT NULL;
