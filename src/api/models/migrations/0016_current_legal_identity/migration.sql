DO $$
DECLARE
  source_row RECORD;
  corrected_body TEXT;
  new_version TEXT := '2026-11-21-brand-fix';
BEGIN
  FOR source_row IN
    SELECT DISTINCT ON (code) *
    FROM content.legal_documents
    WHERE status = 'published'
      AND (
        body ILIKE '%молитвавоина.рф%'
        OR body ILIKE '%Совместные молитвы%'
        OR body ILIKE '%Вещающий%'
        OR body ILIKE '%Слушающий%'
      )
    ORDER BY code, effective_at DESC NULLS LAST, id DESC
  LOOP
    IF EXISTS (
      SELECT 1
      FROM content.legal_documents
      WHERE code = source_row.code AND version = new_version
    ) THEN
      CONTINUE;
    END IF;

    corrected_body := source_row.body;
    corrected_body := replace(corrected_body, 'https://молитвавоина.рф', 'https://molitvavoina.ru');
    corrected_body := replace(corrected_body, 'http://молитвавоина.рф', 'https://molitvavoina.ru');
    corrected_body := replace(corrected_body, 'молитвавоина.рф', 'molitvavoina.ru');
    corrected_body := replace(corrected_body, 'Совместные молитвы', 'Молитва Воина');
    corrected_body := replace(corrected_body, '«Совместные молитвы»', '«Молитва Воина»');
    corrected_body := replace(corrected_body, 'Вещающий', 'Ведущий трансляции');
    corrected_body := replace(corrected_body, 'Слушающий', 'Участник трансляции');

    UPDATE content.legal_documents
    SET status = 'archived',
        archived_at = CURRENT_TIMESTAMP,
        archived_by_user_id = COALESCE(source_row.published_by_user_id, source_row.created_by_user_id),
        updated_at = CURRENT_TIMESTAMP
    WHERE id = source_row.id;

    INSERT INTO content.legal_documents (
      code,
      name,
      version,
      body,
      status,
      effective_at,
      created_by_user_id,
      updated_by_user_id,
      published_by_user_id,
      published_at,
      created_at,
      updated_at
    ) VALUES (
      source_row.code,
      source_row.name,
      new_version,
      corrected_body,
      'published',
      CURRENT_TIMESTAMP,
      source_row.created_by_user_id,
      COALESCE(source_row.updated_by_user_id, source_row.created_by_user_id),
      COALESCE(source_row.published_by_user_id, source_row.created_by_user_id),
      CURRENT_TIMESTAMP,
      CURRENT_TIMESTAMP,
      CURRENT_TIMESTAMP
    );
  END LOOP;
END $$;
