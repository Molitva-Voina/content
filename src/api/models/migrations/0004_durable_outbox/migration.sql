CREATE TABLE content.outbox_events (
  id BIGSERIAL PRIMARY KEY,
  event_id UUID NOT NULL DEFAULT gen_random_uuid(),
  topic VARCHAR(150) NOT NULL,
  payload JSONB NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  attempts INTEGER NOT NULL DEFAULT 0,
  available_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ(6),
  last_error TEXT,
  CONSTRAINT outbox_events_event_id_key UNIQUE (event_id),
  CONSTRAINT outbox_events_status_check CHECK (status IN ('PENDING', 'PROCESSING', 'COMPLETED'))
);

CREATE INDEX idx_content_outbox_pending
  ON content.outbox_events(status, available_at, id);
