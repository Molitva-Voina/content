CREATE TYPE content.personal_prayer_kind AS ENUM ('prayer', 'akathist', 'moleben');

CREATE TABLE content.personal_prayers (
    id BIGSERIAL PRIMARY KEY,
    owner_user_id BIGINT NOT NULL,
    kind content.personal_prayer_kind NOT NULL DEFAULT 'prayer',
    name VARCHAR(200) NOT NULL,
    body TEXT NOT NULL,
    body_html TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_content_personal_prayers_sort_order CHECK (sort_order >= 0),
    CONSTRAINT ck_content_personal_prayers_name_not_blank CHECK (BTRIM(name) <> ''),
    CONSTRAINT ck_content_personal_prayers_body_not_blank CHECK (BTRIM(body) <> '')
);

CREATE INDEX idx_content_personal_prayers_owner
    ON content.personal_prayers (owner_user_id, kind, sort_order, created_at);
