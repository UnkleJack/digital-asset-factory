-- The Live tab (owner, 2026-12-28 and 2026-12-30): what is posted, on every platform.
--
-- live_posts holds what external_listings can't: something that is up on a platform without a DAF listing behind it.
-- Either the owner typed it in, or Gumroad reported it and the owner ticked it. Anything not known stays NULL.
-- These rows never feed the Sales page (owner's choice).
CREATE TABLE live_posts (
  id TEXT PRIMARY KEY,
  -- A platform id from src/core/platforms.ts, or the name the owner typed for one that isn't in that list.
  platform TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  price_cents INTEGER CHECK (price_cents IS NULL OR price_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  -- The DAF product it is, when the owner says it is one.
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  source TEXT NOT NULL CHECK (source IN ('typed','gumroad')),
  external_id TEXT,
  state TEXT NOT NULL DEFAULT 'unknown' CHECK (state IN ('active','draft','inactive','removed','unknown')),
  last_reconciled_at TEXT,
  removed_at TEXT,
  removed_by TEXT CHECK (removed_by IN ('user','gumroad')),
  -- The day it went up (YYYY-MM-DD), if the owner said.
  posted_on TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX live_posts_ext ON live_posts(platform, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX live_posts_product ON live_posts(product_id);

-- When a listing came down, and who said so. The row itself is kept.
ALTER TABLE external_listings ADD COLUMN removed_at TEXT;
ALTER TABLE external_listings ADD COLUMN removed_by TEXT CHECK (removed_by IN ('user','gumroad'));
