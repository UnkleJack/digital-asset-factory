-- Pin queue (owner chose "A now, B later" on 2026-12-08): which of a product's Pinterest pins the owner has posted.
-- The Factory never posts to Pinterest itself. The owner posts each pin by hand and ticks "Mark posted", and this table
-- remembers that so the pin leaves the "waiting" list. Undoing the tick deletes the row.
--
-- A pin is named by its version and its number (pin-1.png is 1), not by its file record: repackaging a version writes
-- the marketing kit again with new file records, and a posted pin must stay posted.
CREATE TABLE pin_posts (
  version_id TEXT NOT NULL REFERENCES product_versions(id) ON DELETE CASCADE,
  pin_no INTEGER NOT NULL CHECK (pin_no >= 1),
  -- The published listing the pin links to (a product can be live on more than one marketplace).
  listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  -- The board name the owner posted it to, as typed.
  board TEXT NOT NULL DEFAULT '',
  -- The full link the pin points at, tracking ending included.
  link TEXT NOT NULL,
  -- Optional: the pin's own address on Pinterest, pasted by the owner.
  pin_url TEXT,
  posted_at TEXT NOT NULL,
  PRIMARY KEY (version_id, pin_no)
);
CREATE INDEX pin_posts_listing ON pin_posts(listing_id);
