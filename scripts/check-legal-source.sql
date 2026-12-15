WITH candidates AS (
    SELECT DISTINCT ON (code) id,code,body FROM content.legal_documents
    WHERE status='published' AND (body ILIKE '%молитвавоина.рф%' OR body ILIKE '%Совместные молитвы%'
      OR body ILIKE '%Вещающий%' OR body ILIKE '%Слушающий%')
    ORDER BY code,effective_at DESC NULLS LAST,id DESC
  ) SELECT count(*) FROM candidates c WHERE c.id IS DISTINCT FROM (
    SELECT id FROM content.legal_documents WHERE code=c.code AND status='published' AND effective_at<=CURRENT_TIMESTAMP
    ORDER BY effective_at DESC,id DESC LIMIT 1
  ) OR EXISTS (SELECT 1 FROM content.legal_documents WHERE code=c.code AND version='2026-11-21-brand-fix');
