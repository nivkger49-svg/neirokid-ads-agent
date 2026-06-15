CREATE TABLE IF NOT EXISTS creative_hypotheses (
  id TEXT PRIMARY KEY,
  hypothesis_number TEXT NOT NULL UNIQUE,
  pain TEXT,
  angle TEXT,
  hook TEXT,
  proof TEXT,
  format TEXT,
  visual TEXT,
  offer TEXT,
  cta TEXT,
  test_goal TEXT NOT NULL,
  parent_hypothesis_id TEXT,
  status TEXT NOT NULL,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (parent_hypothesis_id) REFERENCES creative_hypotheses(id)
);

CREATE TABLE IF NOT EXISTS creative_hypothesis_mapping (
  id TEXT PRIMARY KEY,
  hypothesis_id TEXT NOT NULL,
  creative_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (hypothesis_id) REFERENCES creative_hypotheses(id),
  FOREIGN KEY (creative_id) REFERENCES creative_registry(creative_id),
  UNIQUE(hypothesis_id, creative_id)
);

CREATE INDEX IF NOT EXISTS idx_creative_hypotheses_number
  ON creative_hypotheses(hypothesis_number);

CREATE INDEX IF NOT EXISTS idx_creative_hypotheses_status
  ON creative_hypotheses(status);

CREATE INDEX IF NOT EXISTS idx_creative_hypotheses_test_goal
  ON creative_hypotheses(test_goal);

CREATE INDEX IF NOT EXISTS idx_creative_hypothesis_mapping_hypothesis_id
  ON creative_hypothesis_mapping(hypothesis_id);

CREATE INDEX IF NOT EXISTS idx_creative_hypothesis_mapping_creative_id
  ON creative_hypothesis_mapping(creative_id);
