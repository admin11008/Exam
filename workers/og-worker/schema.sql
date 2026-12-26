CREATE TABLE IF NOT EXISTS og_items (
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  meta TEXT NOT NULL,
  image_b64 TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (kind, id)
);
