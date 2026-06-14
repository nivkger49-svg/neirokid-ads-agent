ALTER TABLE meta_daily_metrics ADD COLUMN actions_json TEXT;
ALTER TABLE meta_daily_metrics ADD COLUMN cost_per_action_type_json TEXT;
ALTER TABLE meta_daily_metrics ADD COLUMN action_values_json TEXT;
ALTER TABLE meta_daily_metrics ADD COLUMN purchase_roas_json TEXT;
ALTER TABLE meta_daily_metrics ADD COLUMN meta_purchases REAL;
ALTER TABLE meta_daily_metrics ADD COLUMN meta_purchase_value REAL;
ALTER TABLE meta_daily_metrics ADD COLUMN meta_cpa REAL;
ALTER TABLE meta_daily_metrics ADD COLUMN meta_roas REAL;
