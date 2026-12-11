-- 0002_contact_contract_shape — re-shape shipsite_contact_messages to what the
-- backend contract (001_contact_messages) and the owner's Studio inbox read:
-- id "msg_" + 16 hex, path (the page sent from), payload (JSON with name,
-- email and message), created_at (ISO time). Existing rows are carried over.
CREATE TABLE shipsite_contact_messages_v2 (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO shipsite_contact_messages_v2 (id, path, payload, created_at)
SELECT
  'msg_' || lower(hex(randomblob(8))),
  '/',
  json_object('name', name, 'email', email, 'message', message),
  submitted_at
FROM shipsite_contact_messages;
DROP TABLE shipsite_contact_messages;
ALTER TABLE shipsite_contact_messages_v2 RENAME TO shipsite_contact_messages;
CREATE INDEX IF NOT EXISTS idx_contact_created_at ON shipsite_contact_messages(created_at);
