CREATE TABLE content.library_categories (
    id BIGSERIAL PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    slug VARCHAR(160) NOT NULL UNIQUE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_content_library_categories_name CHECK (LENGTH(BTRIM(name)) > 0),
    CONSTRAINT ck_content_library_categories_slug CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$')
);

CREATE INDEX idx_content_library_categories_public
    ON content.library_categories (is_active, sort_order, name);

ALTER TABLE content.library_books
    ADD COLUMN category_id BIGINT,
    ADD CONSTRAINT fk_content_library_books_category
      FOREIGN KEY (category_id) REFERENCES content.library_categories(id) ON DELETE SET NULL;

CREATE INDEX idx_content_library_books_category
    ON content.library_books (category_id, status, published_at DESC);
