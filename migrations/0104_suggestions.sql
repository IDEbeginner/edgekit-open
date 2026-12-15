-- Contribute page: tool ideas and fixes from visitors. Private: only the owner reads them (npm run suggestions).
-- ip_hash = SHA-256 of the visitor IP, only for the 5-a-day limit.
CREATE TABLE IF NOT EXISTS suggestions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('tool', 'fix', 'other')),
  title TEXT NOT NULL,
  details TEXT NOT NULL,
  contact TEXT,
  ip_hash TEXT NOT NULL,
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS suggestions_ip ON suggestions (ip_hash, created);
