-- Automatic broadcasts also need a valid tag when a pre-existing schedule has no tagged sources.
INSERT INTO content.catalog_tags (name, normalized_name)
VALUES ('По расписанию', 'по расписанию')
ON CONFLICT (normalized_name) DO NOTHING;
