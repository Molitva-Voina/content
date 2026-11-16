CREATE TABLE content.legacy_migration_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_system VARCHAR(50) NOT NULL,
  source_filename VARCHAR(500) NOT NULL,
  source_checksum CHAR(64) NOT NULL,
  uploads_checksum CHAR(64),
  importer_version VARCHAR(30) NOT NULL,
  mode VARCHAR(20) NOT NULL,
  status VARCHAR(20) NOT NULL,
  manifest JSONB NOT NULL DEFAULT '{}'::jsonb,
  report JSONB NOT NULL DEFAULT '{}'::jsonb,
  failure JSONB,
  started_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMPTZ(6),
  CONSTRAINT ck_content_legacy_migration_run_mode
    CHECK (mode IN ('dry-run', 'apply')),
  CONSTRAINT ck_content_legacy_migration_run_status
    CHECK (status IN ('running', 'completed', 'completed_with_warnings', 'failed'))
);

CREATE INDEX idx_content_legacy_migration_runs_status
  ON content.legacy_migration_runs (status, started_at DESC);

CREATE INDEX idx_content_legacy_migration_runs_source
  ON content.legacy_migration_runs (source_system, source_checksum, mode);

COMMENT ON TABLE content.legacy_migration_runs IS
  'Auditable manifest and outcome for a complete legacy PHP import attempt.';
