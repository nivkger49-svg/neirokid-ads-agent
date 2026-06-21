ALTER TABLE creative_registry ADD COLUMN intake_type TEXT DEFAULT 'spec_missing';
ALTER TABLE creative_registry ADD COLUMN metadata_source TEXT DEFAULT 'local_stt_inference';
ALTER TABLE creative_registry ADD COLUMN confidence_score REAL;
ALTER TABLE creative_registry ADD COLUMN needs_review INTEGER DEFAULT 0;
