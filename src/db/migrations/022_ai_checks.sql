-- "Check the free AIs" (owner, 2026-12-05, items 30 and 31): one real call per free image AI and per picture-reading
-- model, with what came back, so Settings can show when each was last seen working and the owner can pick one that does.
CREATE TABLE ai_checks (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('image','vision')),
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  ok INTEGER NOT NULL,
  -- 'ok', 'failed', or 'skipped' (no key saved, so no call was made)
  outcome TEXT NOT NULL CHECK (outcome IN ('ok','failed','skipped')),
  ms INTEGER,
  detail TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  bytes INTEGER,
  checked_at TEXT NOT NULL
);
CREATE INDEX ai_checks_latest ON ai_checks(kind, provider, model, checked_at);
