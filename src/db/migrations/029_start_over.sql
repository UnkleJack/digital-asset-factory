-- "Start over" (owner, 2026-12-14): on Batch approval's Reject popup, for a product that keeps failing. One click
-- rejects the version and starts a fresh one from the same brief and settings (new seed, the AI writes new words).
-- It IS a rejection: the decision row counts in the stats and puts the version on Rework under "Rejected by you".
-- But it names no part, so it teaches the AI nothing: rows marked here are kept out of the notes the AI reads,
-- the Notes for the AI list and the research digest's review history. The optional note is never AI-checked.
ALTER TABLE approval_decisions ADD COLUMN started_over INTEGER NOT NULL DEFAULT 0;
