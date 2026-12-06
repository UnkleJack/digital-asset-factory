-- Product types built in the app (owner, 2026-12-05, item 9: "custom product types"; decided: a "New product type"
-- builder). The recipe is the sections a new product starts with; each product keeps its own copy.
CREATE TABLE custom_product_types (
  id TEXT PRIMARY KEY,              -- 'custom-' + a slug of the first name it was saved with; never reused
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  keywords TEXT NOT NULL DEFAULT '[]', -- JSON array of search words for listings
  recipe TEXT NOT NULL,             -- JSON: { coverSubtitle, sections: [{ block, heading, pages, items }] }
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT                  -- hidden from New product; products already made keep working
);
