-- shipsite_events: the site's own event record (owner-accounts.md). The site's
-- pages POST every key event (visit, task_start, task_complete, export) to
-- POST /api/_site/events; the Worker stores it here.
CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT,
  props TEXT,
  occurred_at TEXT,
  sid TEXT
);
CREATE INDEX IF NOT EXISTS idx_shipsite_events_occurred_at ON shipsite_events(occurred_at);
