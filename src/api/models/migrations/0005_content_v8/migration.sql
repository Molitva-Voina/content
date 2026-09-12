ALTER TABLE content.email_templates
  ADD COLUMN locale VARCHAR(16) NOT NULL DEFAULT 'ru',
  ADD COLUMN version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN variable_schema JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE content.email_templates
  DROP CONSTRAINT IF EXISTS email_templates_code_key;

CREATE UNIQUE INDEX uq_content_email_templates_code_locale
  ON content.email_templates(code, locale);

ALTER TABLE content.email_templates
  ADD CONSTRAINT ck_content_email_templates_locale
    CHECK (locale ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  ADD CONSTRAINT ck_content_email_templates_version
    CHECK (version > 0),
  ADD CONSTRAINT ck_content_email_templates_variable_schema
    CHECK (jsonb_typeof(variable_schema) = 'object');

CREATE INDEX idx_content_outbox_topic_pending
  ON content.outbox_events(topic, status, available_at, id);
