-- The idea inbox (owner, 2026-12-05): an idea is saved the moment it is typed, before any product exists, so
-- firing off several ideas in a row never loses one while the factory is busy. A background job turns each
-- idea into a product; with no AI it waits for the owner to pick a product type.
CREATE TABLE idea_inbox (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  -- Optional: the product type the owner already picked, and any settings for it (JSON).
  product_type TEXT,
  params TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','making','made','needs_type','failed','discarded')),
  product_id TEXT REFERENCES products(id),
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idea_inbox_status ON idea_inbox(status, created_at);
