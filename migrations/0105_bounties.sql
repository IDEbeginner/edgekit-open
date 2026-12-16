-- Contribution bounties: 0.25 SOL per approved idea, 1 SOL per merged tool (owner decides, pays by hand).
-- suggestions.wallet: where the sender wants an idea bounty paid (optional, private).
ALTER TABLE suggestions ADD COLUMN wallet TEXT;
-- The public board: only rows the owner approved (npm run bounties). wallet is never shown publicly.
CREATE TABLE IF NOT EXISTS bounties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('idea', 'pr')),
  suggestion_id INTEGER,
  title TEXT NOT NULL,
  credit TEXT,
  wallet TEXT,
  reward_lamports INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('approved', 'paid')),
  link TEXT,
  paid_tx TEXT,
  created INTEGER NOT NULL,
  paid_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS bounties_suggestion ON bounties (suggestion_id) WHERE suggestion_id IS NOT NULL;
