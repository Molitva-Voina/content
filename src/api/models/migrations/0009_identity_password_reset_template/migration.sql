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
  'identity.password-reset',
  'ru',
  1,
  'Восстановление доступа',
  'Восстановление доступа к аккаунту «Молитва Воина»',
  '<!doctype html><html lang="ru"><body style="margin:0;padding:32px;background:#0b0c0e;color:#f4efe5;font-family:Arial,sans-serif"><main style="max-width:600px;margin:0 auto;padding:32px;border:1px solid #3a352a;border-radius:12px;background:#15171b"><h1 style="margin:0 0 20px;font-size:28px">Восстановление доступа</h1><p style="font-size:16px;line-height:1.6">Мы получили запрос на смену пароля вашего аккаунта.</p><p style="margin:28px 0"><a href="{{resetUrl}}" style="display:inline-block;padding:14px 22px;border-radius:6px;background:#c5a55a;color:#101114;text-decoration:none;font-weight:700">Задать новый пароль</a></p><p style="font-size:14px;line-height:1.6;color:#b9b1a2">Если вы не запрашивали восстановление доступа, просто проигнорируйте это письмо.</p></main></body></html>',
  E'Восстановление доступа к аккаунту «Молитва Воина»\n\nМы получили запрос на смену пароля. Откройте ссылку, чтобы задать новый пароль:\n{{resetUrl}}\n\nЕсли вы не запрашивали восстановление доступа, проигнорируйте это письмо.',
  '["resetUrl"]'::jsonb,
  '{"resetUrl":{"type":"string","format":"url","maxLength":500}}'::jsonb,
  TRUE,
  0
)
ON CONFLICT (code, locale) DO NOTHING;
