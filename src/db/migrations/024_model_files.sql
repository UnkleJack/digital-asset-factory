-- 3D model files the owner imports to sell as packs (owner, 2026-12-05, item 9: "3D means importing and packaging the
-- owner's models, not generating them"). The file is kept as it came; what the app learned by reading it is stored beside it.
CREATE TABLE model_files (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  original_name TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('glb','gltf','obj','fbx')),
  rel_path TEXT NOT NULL UNIQUE,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL UNIQUE,
  -- JSON: triangles, vertices, materials, textures, animations, bounding box, notes; null for formats the app cannot read inside (FBX)
  stats TEXT,
  -- Optional picture of the model made in the owner's own 3D tool, for the contact sheet.
  preview_rel_path TEXT UNIQUE,
  preview_mime TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
