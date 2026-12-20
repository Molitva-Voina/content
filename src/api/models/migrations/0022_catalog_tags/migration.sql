BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE content.catalog_tags (
    id SERIAL PRIMARY KEY,
    name VARCHAR(60) NOT NULL,
    normalized_name VARCHAR(120) NOT NULL,
    created_by_user_id BIGINT,
    created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_content_catalog_tag_name CHECK (length(btrim(name)) > 0)
);
CREATE UNIQUE INDEX uq_content_catalog_tag_name ON content.catalog_tags(normalized_name);

INSERT INTO content.catalog_tags (name, normalized_name) VALUES
    ('О здравии', 'о здравии'),
    ('О воинах', 'о воинах'),
    ('О семье', 'о семье'),
    ('О детях', 'о детях'),
    ('Об упокоении', 'об упокоении'),
    ('О мире', 'о мире'),
    ('О путешествующих', 'о путешествующих'),
    ('Помощь в учёбе', 'помощь в учебе'),
    ('В трудную минуту', 'в трудную минуту'),
    ('Благодарение', 'благодарение'),
    ('Священное Писание', 'священное писание'),
    ('Жития святых', 'жития святых');

ALTER TABLE content.library_books ADD COLUMN tag_ids INTEGER[] NOT NULL DEFAULT '{}',
    ADD CONSTRAINT ck_content_book_tags CHECK (cardinality(tag_ids) <= 5);
ALTER TABLE content.prayer_texts ADD COLUMN tag_ids INTEGER[] NOT NULL DEFAULT '{}',
    ADD CONSTRAINT ck_content_prayer_tags CHECK (cardinality(tag_ids) <= 5);
CREATE INDEX idx_content_library_books_tags ON content.library_books USING gin (tag_ids);
CREATE INDEX idx_content_prayer_texts_tags ON content.prayer_texts USING gin (tag_ids);
COMMIT;
