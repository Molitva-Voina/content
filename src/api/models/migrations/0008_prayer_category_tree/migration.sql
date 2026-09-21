ALTER TABLE content.prayer_categories
    ADD COLUMN parent_id BIGINT;

ALTER TABLE content.prayer_categories
    ADD CONSTRAINT fk_content_prayer_categories_parent
        FOREIGN KEY (parent_id)
        REFERENCES content.prayer_categories(id)
        ON DELETE RESTRICT,
    ADD CONSTRAINT ck_content_prayer_categories_not_self_parent
        CHECK (parent_id IS NULL OR parent_id <> id);

DROP INDEX content.uq_content_prayer_categories_name_ci;

CREATE UNIQUE INDEX uq_content_prayer_categories_sibling_name_ci
    ON content.prayer_categories (COALESCE(parent_id, 0), LOWER(name));

CREATE INDEX idx_content_prayer_categories_tree
    ON content.prayer_categories (parent_id, sort_order, name);

CREATE OR REPLACE FUNCTION content.prevent_prayer_category_cycle()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    creates_cycle BOOLEAN;
BEGIN
    IF NEW.parent_id IS NULL THEN
        RETURN NEW;
    END IF;

    WITH RECURSIVE ancestors(id, parent_id) AS (
        SELECT category.id, category.parent_id
        FROM content.prayer_categories category
        WHERE category.id = NEW.parent_id

        UNION

        SELECT category.id, category.parent_id
        FROM content.prayer_categories category
        JOIN ancestors ON category.id = ancestors.parent_id
    )
    SELECT EXISTS (
        SELECT 1 FROM ancestors WHERE id = NEW.id
    ) INTO creates_cycle;

    IF creates_cycle THEN
        RAISE EXCEPTION 'Prayer category hierarchy cannot contain a cycle'
            USING ERRCODE = '23514', CONSTRAINT = 'ck_content_prayer_categories_acyclic';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_content_prayer_categories_prevent_cycle
    BEFORE INSERT OR UPDATE OF parent_id ON content.prayer_categories
    FOR EACH ROW
    EXECUTE FUNCTION content.prevent_prayer_category_cycle();
