-- Authorship records (owner, 2026-12-28). The truth is data/images/<id>/record.json; these tables only find it quickly.
-- Nothing here points at products with a foreign key: a record outlives the product it was made for.
CREATE TABLE image_records (
  id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL UNIQUE,
  record_key TEXT NOT NULL UNIQUE,
  product_id TEXT,
  slot TEXT NOT NULL,
  record_sha TEXT NOT NULL,
  kept INTEGER,
  machine_steps INTEGER NOT NULL DEFAULT 0,
  human_steps INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX image_records_product ON image_records(product_id);

-- Which file in a record is which picture of which product version.
CREATE TABLE image_record_links (
  version_id TEXT NOT NULL,
  picture TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  record_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  file TEXT NOT NULL,
  PRIMARY KEY (version_id, picture, sha256)
);
CREATE INDEX image_record_links_record ON image_record_links(record_id);

-- One per product with more than one picture, and per bundle: data/images/books/<id>.json.
CREATE TABLE book_records (
  id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL UNIQUE,
  product_id TEXT NOT NULL UNIQUE,
  record_sha TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
