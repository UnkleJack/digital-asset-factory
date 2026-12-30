-- "Build from this picture" (owner, 2026-12-30): a picture ComfyUI made from another picture on the Imports shelf
-- remembers which one. No foreign key: the starting picture may be deleted later, and the record of it stays.
ALTER TABLE reference_items ADD COLUMN built_from TEXT;
