-- "Set aside" (owner, 2026-12-12): a manual override that takes an item off Batch approval and Rework when it keeps
-- getting stuck, for example because the reason check refuses every reason written for it. It is NOT a decision:
-- no approval_decisions row is written, so it is never counted as a rejection, never reaches the notes the AI
-- reads, and never invalidates anything. Nothing is deleted. "Put back" removes the row and the item returns.
CREATE TABLE set_aside (
  version_id TEXT PRIMARY KEY REFERENCES product_versions(id) ON DELETE CASCADE,
  note TEXT NOT NULL DEFAULT '',
  set_by TEXT NOT NULL DEFAULT 'user',
  set_at TEXT NOT NULL
);
