-- Hao Grid — Cloudflare D1 schema (free tier: 500 MB/DB, 100k row-writes/day)
-- One row per signal. content_hash is the SHA-256 (hex) of
-- `${sourceUrl}|${externalId}|${title}` — same dedupe contract as
-- server/store.ts, enforced by the DB instead of in-memory state.

CREATE TABLE IF NOT EXISTS signals (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  content_hash  TEXT NOT NULL UNIQUE,
  external_id   TEXT,
  title         TEXT NOT NULL,
  summary       TEXT,
  link          TEXT,
  source_url    TEXT NOT NULL,
  category      TEXT NOT NULL DEFAULT 'Deal',
  priority      TEXT NOT NULL DEFAULT 'Routine',
  published_at  TEXT NOT NULL,
  raw_evidence  TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_signals_published ON signals (published_at DESC);

-- Optional webhook-dispatch log (Discord/Telegram/email), mirrors dispatchLogs.
CREATE TABLE IF NOT EXISTS dispatch_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  channel     TEXT NOT NULL,
  signal_id   INTEGER,
  ok          INTEGER NOT NULL DEFAULT 0,
  detail      TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
