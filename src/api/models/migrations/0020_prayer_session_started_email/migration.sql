INSERT INTO content.email_templates (
  code,
  locale,
  version,
  name,
  subject,
  body_html,
  body_text,
  allowed_variables,
  variable_schema,
  is_active,
  created_by_user_id
)
VALUES (
  'prayer.session-started',
  'ru',
  1,
  'Уведомление о начале молитвы',
  'Молитва началась',
  '<!doctype html><html lang="ru"><body style="margin:0;padding:32px;background:#f4f6fb;color:#303744;font-family:Arial,sans-serif"><main style="max-width:600px;margin:0 auto;overflow:hidden;border:1px solid #dfe4ee;border-radius:18px;background:#ffffff"><header style="padding:28px 32px;background:#465d9f;color:#ffffff"><div style="font-size:14px;letter-spacing:.08em;text-transform:uppercase;opacity:.85">Молитва Воина</div><h1 style="margin:10px 0 0;font-size:28px">Молитва началась</h1></header><section style="padding:30px 32px"><p style="margin:0 0 22px;font-size:16px;line-height:1.65">Совместная молитва уже началась. Вы можете присоединиться прямо сейчас.</p><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0;border:1px solid #e3e7f0;border-radius:10px;background:#f8f9fc"><tr><td style="padding:16px 18px;color:#687184;font-size:13px">Начало</td><td align="right" style="padding:16px 18px;color:#303744;font-size:15px;font-weight:bold">{{startedAt}}</td></tr><tr><td style="padding:16px 18px;border-top:1px solid #e3e7f0;color:#687184;font-size:13px">Номер молитвы</td><td align="right" style="padding:16px 18px;border-top:1px solid #e3e7f0;color:#303744;font-size:15px">{{sessionId}}</td></tr></table><p style="margin:22px 0 0;color:#687184;font-size:13px;line-height:1.6">Откройте «Молитву Воина», чтобы присоединиться к трансляции.</p></section></main></body></html>',
  E'Молитва Воина\n\nМолитва началась. Вы можете присоединиться прямо сейчас.\n\nНачало: {{startedAt}}\nНомер молитвы: {{sessionId}}',
  '["sessionId","contentRevision","startedAt"]'::jsonb,
  '{"sessionId":{"type":"string","maxLength":32},"contentRevision":{"type":"number"},"startedAt":{"type":"string","maxLength":64}}'::jsonb,
  TRUE,
  0
)
ON CONFLICT (code, locale) DO UPDATE
SET name = EXCLUDED.name,
    subject = EXCLUDED.subject,
    body_html = EXCLUDED.body_html,
    body_text = EXCLUDED.body_text,
    allowed_variables = EXCLUDED.allowed_variables,
    variable_schema = EXCLUDED.variable_schema,
    is_active = TRUE,
    version = content.email_templates.version + 1,
    updated_at = CURRENT_TIMESTAMP;
