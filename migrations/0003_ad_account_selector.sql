ALTER TABLE meta_daily_metrics ADD COLUMN account_id TEXT;
ALTER TABLE report_runs ADD COLUMN account_id TEXT;
ALTER TABLE daily_reports ADD COLUMN account_id TEXT;
ALTER TABLE creative_launches ADD COLUMN account_key TEXT;
ALTER TABLE creative_launches ADD COLUMN account_id TEXT;

CREATE INDEX IF NOT EXISTS idx_meta_daily_metrics_account_date
  ON meta_daily_metrics(account_id, report_date);

CREATE INDEX IF NOT EXISTS idx_daily_reports_account_date
  ON daily_reports(account_id, report_date);
