UPDATE content.email_templates
SET subject = REPLACE(subject, 'через 15 минут', 'через 5 минут'),
    body_html = REPLACE(body_html, 'в течение 15 минут', 'в течение 5 минут'),
    body_text = REPLACE(body_text, 'через 15 минут', 'через 5 минут'),
    version = version + 1,
    updated_at = CURRENT_TIMESTAMP
WHERE code = 'prayer.session-reminder'
  AND locale = 'ru'
  AND (
    subject LIKE '%через 15 минут%'
    OR body_html LIKE '%в течение 15 минут%'
    OR body_text LIKE '%через 15 минут%'
  );
