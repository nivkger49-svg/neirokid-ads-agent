CREATE TABLE IF NOT EXISTS report_runs (
  id TEXT PRIMARY KEY,
  report_date TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  error_message TEXT
);

CREATE TABLE IF NOT EXISTS meta_daily_metrics (
  id TEXT PRIMARY KEY,
  report_run_id TEXT NOT NULL,
  report_date TEXT NOT NULL,
  level TEXT NOT NULL,
  campaign_id TEXT,
  campaign_name TEXT,
  adset_id TEXT,
  adset_name TEXT,
  ad_id TEXT,
  ad_name TEXT,
  spend REAL NOT NULL DEFAULT 0,
  impressions INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  ctr REAL NOT NULL DEFAULT 0,
  cpm REAL NOT NULL DEFAULT 0,
  cpc REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (report_run_id) REFERENCES report_runs(id)
);

CREATE TABLE IF NOT EXISTS daily_reports (
  id TEXT PRIMARY KEY,
  report_run_id TEXT NOT NULL,
  report_date TEXT NOT NULL,
  json_payload TEXT NOT NULL,
  markdown TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (report_run_id) REFERENCES report_runs(id)
);

CREATE TABLE IF NOT EXISTS rule_evaluations (
  id TEXT PRIMARY KEY,
  report_run_id TEXT NOT NULL,
  report_date TEXT NOT NULL,
  entity_level TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  recommendation TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (report_run_id) REFERENCES report_runs(id)
);

CREATE TABLE IF NOT EXISTS recommendations (
  id TEXT PRIMARY KEY,
  report_run_id TEXT NOT NULL,
  report_date TEXT NOT NULL,
  entity_level TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  recommendation TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'report_only',
  created_at TEXT NOT NULL,
  FOREIGN KEY (report_run_id) REFERENCES report_runs(id)
);

CREATE TABLE IF NOT EXISTS agent_logs (
  id TEXT PRIMARY KEY,
  report_run_id TEXT,
  level TEXT NOT NULL,
  message TEXT NOT NULL,
  context_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_meta_daily_metrics_report_date
  ON meta_daily_metrics(report_date);

CREATE INDEX IF NOT EXISTS idx_daily_reports_report_date
  ON daily_reports(report_date);

CREATE INDEX IF NOT EXISTS idx_rule_evaluations_report_date
  ON rule_evaluations(report_date);

CREATE INDEX IF NOT EXISTS idx_recommendations_report_date
  ON recommendations(report_date);
