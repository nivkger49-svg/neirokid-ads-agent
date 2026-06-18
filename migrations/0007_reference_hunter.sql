CREATE TABLE IF NOT EXISTS reference_hunter_references (
  id TEXT PRIMARY KEY,
  product TEXT NOT NULL,
  source TEXT NOT NULL,
  source_label TEXT,
  brand_name TEXT,
  platform TEXT,
  niche TEXT,
  keyword TEXT,
  hook TEXT,
  body_text TEXT,
  pain TEXT,
  promise TEXT,
  format TEXT,
  visual_description TEXT,
  cta TEXT,
  score INTEGER,
  reason TEXT,
  metrics_json TEXT,
  media_url TEXT,
  profile_url TEXT,
  ad_library_url TEXT,
  landing_url TEXT,
  original_url TEXT,
  raw_json TEXT,
  text_hash TEXT,
  relevance_score INTEGER,
  matched_positive_terms TEXT,
  matched_negative_terms TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'selected', 'rejected', 'adapted')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  collected_at TEXT,
  analyzed_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_reference_hunter_original_url
  ON reference_hunter_references(original_url)
  WHERE original_url IS NOT NULL AND original_url != '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_reference_hunter_media_url
  ON reference_hunter_references(media_url)
  WHERE media_url IS NOT NULL AND media_url != '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_reference_hunter_text_hash
  ON reference_hunter_references(text_hash)
  WHERE text_hash IS NOT NULL AND text_hash != '';

CREATE INDEX IF NOT EXISTS idx_reference_hunter_status_score
  ON reference_hunter_references(status, score, collected_at);

CREATE INDEX IF NOT EXISTS idx_reference_hunter_relevance_score
  ON reference_hunter_references(relevance_score, collected_at);

CREATE INDEX IF NOT EXISTS idx_reference_hunter_source_keyword
  ON reference_hunter_references(source, keyword, collected_at);
