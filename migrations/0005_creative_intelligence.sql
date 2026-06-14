CREATE TABLE IF NOT EXISTS creative_registry (
  creative_id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  title TEXT,
  hook TEXT,
  pain TEXT,
  angle TEXT,
  format TEXT,
  offer TEXT,
  cta TEXT,
  language TEXT,
  notes TEXT,
  status TEXT NOT NULL,
  source_file TEXT,
  meta_video_id TEXT
);

CREATE TABLE IF NOT EXISTS creative_meta_mapping (
  id TEXT PRIMARY KEY,
  creative_id TEXT NOT NULL,
  campaign_id TEXT,
  adset_id TEXT,
  ad_id TEXT,
  meta_video_id TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (creative_id) REFERENCES creative_registry(creative_id)
);

CREATE INDEX IF NOT EXISTS idx_creative_registry_status
  ON creative_registry(status);

CREATE INDEX IF NOT EXISTS idx_creative_meta_mapping_creative_id
  ON creative_meta_mapping(creative_id);

CREATE INDEX IF NOT EXISTS idx_creative_meta_mapping_campaign_id
  ON creative_meta_mapping(campaign_id);

CREATE INDEX IF NOT EXISTS idx_creative_meta_mapping_adset_id
  ON creative_meta_mapping(adset_id);

CREATE INDEX IF NOT EXISTS idx_creative_meta_mapping_ad_id
  ON creative_meta_mapping(ad_id);

CREATE INDEX IF NOT EXISTS idx_creative_meta_mapping_video_id
  ON creative_meta_mapping(meta_video_id);
