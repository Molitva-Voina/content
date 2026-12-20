INSERT INTO content.email_templates (
  code, locale, version, name, subject, body_html, body_text,
  allowed_variables, variable_schema, is_active, created_by_user_id
) VALUES (
  'prayer.request-fulfilled', 'ru', 1, 'Удовлетворение прошения о молитве',
  'Ваше прошение о молитве удовлетворено',
  $html$<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#f4f6fb;color:#303744;font-family:Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:20px;border:1px solid #dfe6f3">
  <tr><td style="padding:28px 28px 24px;background:#eaf1ff;border-radius:20px 20px 0 0;color:#314775">
    <div style="font-size:14px;font-weight:bold">Молитва Воина</div>
    <h1 style="margin:12px 0 0;font-size:25px;line-height:1.3">Прошение удовлетворено</h1>
  </td></tr>
  <tr><td style="padding:28px;font-size:16px;line-height:1.6;overflow-wrap:anywhere">
    <p style="margin:0 0 20px">Сообщество «{{groupName}}» удовлетворило ваше прошение о молитве на тему «{{topicName}}».</p>
    <a href="https://molitvavoina.ru/prayer-requests#my-prayer-requests" style="display:inline-block;padding:12px 20px;border-radius:12px;background:#465d9f;color:#ffffff;font-weight:bold;text-decoration:none">Мои прошения</a>
  </td></tr>
</table>
</td></tr></table></body></html>$html$,
  E'Молитва Воина\n\nСообщество «{{groupName}}» удовлетворило ваше прошение о молитве на тему «{{topicName}}».\n\nМои прошения\nhttps://molitvavoina.ru/prayer-requests#my-prayer-requests',
  '["groupName","topicName"]'::jsonb,
  '{"groupName":{"type":"string","maxLength":200},"topicName":{"type":"string","maxLength":240}}'::jsonb,
  TRUE, 0
)
ON CONFLICT (code, locale) DO NOTHING;
