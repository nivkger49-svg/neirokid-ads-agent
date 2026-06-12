CREATE TABLE IF NOT EXISTS creative_launches (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  status TEXT NOT NULL,
  campaign_name TEXT NOT NULL,
  destination_url TEXT NOT NULL,
  daily_budget_usd REAL NOT NULL,
  bid_caps_json TEXT NOT NULL,
  creatives_json TEXT NOT NULL,
  primary_text TEXT NOT NULL,
  headline TEXT NOT NULL,
  preview_json TEXT NOT NULL,
  meta_campaign_id TEXT,
  error_message TEXT
);

CREATE TABLE IF NOT EXISTS creative_launch_actions (
  id TEXT PRIMARY KEY,
  launch_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  action_type TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_name TEXT NOT NULL,
  meta_entity_id TEXT,
  status TEXT NOT NULL,
  request_json TEXT,
  response_json TEXT,
  error_message TEXT,
  FOREIGN KEY (launch_id) REFERENCES creative_launches(id)
);

CREATE INDEX IF NOT EXISTS idx_creative_launches_status
  ON creative_launches(status);

CREATE INDEX IF NOT EXISTS idx_creative_launch_actions_launch_id
  ON creative_launch_actions(launch_id);
