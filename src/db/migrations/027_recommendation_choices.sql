-- Recommendations, owner 2026-12-08/09: Accept does the work, Dismiss hides a suggestion for good, and both feed
-- the notes the AI reads. A dismissal can carry an optional reason (checked by the AI like every other reason box).
ALTER TABLE recommendations ADD COLUMN dismiss_reason TEXT NOT NULL DEFAULT '';
