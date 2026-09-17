ALTER TYPE content.asset_kind ADD VALUE IF NOT EXISTS 'landing_image';
ALTER TYPE content.asset_kind ADD VALUE IF NOT EXISTS 'landing_video_poster';
ALTER TYPE content.asset_kind ADD VALUE IF NOT EXISTS 'landing_document';
ALTER TYPE content.managed_entity_type ADD VALUE IF NOT EXISTS 'asset';
ALTER TYPE content.workflow_action ADD VALUE IF NOT EXISTS 'deleted';

CREATE EXTENSION IF NOT EXISTS pgcrypto;

ALTER TABLE content.pages
  ADD COLUMN published_revision_id BIGINT,
  ADD COLUMN draft_revision_id BIGINT;

CREATE TABLE content.page_revisions (
  id BIGSERIAL PRIMARY KEY,
  page_id BIGINT NOT NULL,
  revision_number INTEGER NOT NULL,
  schema_version INTEGER NOT NULL,
  status content.content_status NOT NULL DEFAULT 'draft',
  document JSONB NOT NULL,
  seo JSONB NOT NULL DEFAULT '{}'::jsonb,
  based_on_revision_id BIGINT,
  checksum CHAR(64) NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_by_user_id BIGINT NOT NULL,
  updated_by_user_id BIGINT,
  published_by_user_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ,
  CONSTRAINT ck_content_page_revisions_document_object CHECK (jsonb_typeof(document) = 'object'),
  CONSTRAINT ck_content_page_revisions_seo_object CHECK (jsonb_typeof(seo) = 'object'),
  CONSTRAINT ck_content_page_revisions_version_positive CHECK (version > 0),
  CONSTRAINT uq_content_page_revisions_number UNIQUE (page_id, revision_number),
  CONSTRAINT fk_content_page_revisions_page FOREIGN KEY (page_id) REFERENCES content.pages(id) ON DELETE CASCADE,
  CONSTRAINT fk_content_page_revisions_based_on FOREIGN KEY (based_on_revision_id) REFERENCES content.page_revisions(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX uq_content_page_revisions_active_draft
  ON content.page_revisions(page_id)
  WHERE status IN ('draft', 'rejected');
CREATE INDEX idx_content_page_revisions_page_status
  ON content.page_revisions(page_id, status, updated_at DESC);

CREATE TABLE content.page_revision_assets (
  revision_id BIGINT NOT NULL,
  asset_id BIGINT NOT NULL,
  PRIMARY KEY (revision_id, asset_id),
  CONSTRAINT fk_content_page_revision_assets_revision FOREIGN KEY (revision_id) REFERENCES content.page_revisions(id) ON DELETE CASCADE,
  CONSTRAINT fk_content_page_revision_assets_asset FOREIGN KEY (asset_id) REFERENCES content.assets(id) ON DELETE RESTRICT
);
CREATE INDEX idx_content_page_revision_assets_asset ON content.page_revision_assets(asset_id);

CREATE TABLE content.page_preview_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  revision_id BIGINT NOT NULL,
  token_hash CHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_content_page_preview_tokens_hash UNIQUE (token_hash),
  CONSTRAINT fk_content_page_preview_tokens_revision FOREIGN KEY (revision_id) REFERENCES content.page_revisions(id) ON DELETE CASCADE
);
CREATE INDEX idx_content_page_preview_tokens_expiry ON content.page_preview_tokens(expires_at);

DO $$
DECLARE
  page_row RECORD;
  parsed_document JSONB;
  revision_id BIGINT;
  revision_checksum TEXT;
BEGIN
  FOR page_row IN SELECT * FROM content.pages LOOP
    BEGIN
      parsed_document := COALESCE(page_row.body::jsonb, '{"schemaVersion":1,"entries":{},"rolePoints":[]}'::jsonb);
      IF jsonb_typeof(parsed_document) <> 'object' THEN
        RAISE EXCEPTION 'not an object';
      END IF;
    EXCEPTION WHEN OTHERS THEN
      parsed_document := jsonb_build_object(
        'schemaVersion', 1,
        'entries', '{}'::jsonb,
        'rolePoints', '[]'::jsonb,
        'migrationWarning', 'Legacy body was not valid JSON'
      );
    END;

    revision_checksum := encode(digest(convert_to(parsed_document::text, 'UTF8'), 'sha256'), 'hex');
    INSERT INTO content.page_revisions (
      page_id, revision_number, schema_version, status, document, seo, checksum,
      created_by_user_id, updated_by_user_id, published_by_user_id,
      created_at, updated_at, published_at
    ) VALUES (
      page_row.id, 1,
      CASE
        WHEN COALESCE(parsed_document->>'schemaVersion', '') ~ '^[0-9]+$'
          THEN (parsed_document->>'schemaVersion')::integer
        ELSE 1
      END,
      page_row.status, parsed_document,
      jsonb_strip_nulls(jsonb_build_object(
        'title', page_row.title,
        'description', page_row.description,
        'canonicalUrl', page_row.canonical_url
      )),
      revision_checksum, page_row.created_by_user_id, page_row.updated_by_user_id,
      page_row.published_by_user_id, page_row.created_at, page_row.updated_at, page_row.published_at
    ) RETURNING id INTO revision_id;

    IF page_row.status = 'published' THEN
      UPDATE content.pages SET published_revision_id = revision_id WHERE id = page_row.id;
    ELSIF page_row.status IN ('draft', 'rejected') THEN
      UPDATE content.pages SET draft_revision_id = revision_id WHERE id = page_row.id;
    END IF;
  END LOOP;
END $$;

ALTER TABLE content.pages
  ADD CONSTRAINT uq_content_pages_published_revision UNIQUE (published_revision_id),
  ADD CONSTRAINT uq_content_pages_draft_revision UNIQUE (draft_revision_id),
  ADD CONSTRAINT fk_content_pages_published_revision FOREIGN KEY (published_revision_id) REFERENCES content.page_revisions(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_content_pages_draft_revision FOREIGN KEY (draft_revision_id) REFERENCES content.page_revisions(id) ON DELETE SET NULL;

CREATE FUNCTION content.prevent_published_revision_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.status = 'published' THEN
    RAISE EXCEPTION 'published page revisions are immutable';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF OLD.status = 'published' AND (
    NEW.document IS DISTINCT FROM OLD.document OR
    NEW.seo IS DISTINCT FROM OLD.seo OR
    NEW.checksum IS DISTINCT FROM OLD.checksum OR
    NEW.schema_version IS DISTINCT FROM OLD.schema_version OR
    NEW.version IS DISTINCT FROM OLD.version
  ) THEN
    RAISE EXCEPTION 'published page revisions are immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_content_page_revisions_immutable
BEFORE UPDATE OR DELETE ON content.page_revisions
FOR EACH ROW EXECUTE FUNCTION content.prevent_published_revision_mutation();
