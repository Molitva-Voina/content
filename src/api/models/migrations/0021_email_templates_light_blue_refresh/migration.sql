WITH template_data (
  code,
  locale,
  name,
  subject,
  preheader,
  eyebrow,
  title,
  content_html,
  body_text,
  allowed_variables,
  variable_schema
) AS (
  VALUES
  (
    'identity.email-verification', 'ru', 'Подтверждение адреса электронной почты',
    'Подтвердите адрес электронной почты', 'Завершите регистрацию в «Молитве Воина».',
    'Регистрация', 'Подтвердите вашу почту',
    $content$
      <p style="margin:0 0 24px;color:#4f596b;font:16px/1.65 Arial,sans-serif;">Спасибо за регистрацию. Подтвердите адрес электронной почты, чтобы активировать аккаунт и войти на сайт.</p>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td align="center" style="padding:4px 0 26px;"><a href="{{verificationUrl}}" target="_blank" style="display:inline-block;padding:14px 26px;border-radius:8px;background:#465d9f;color:#ffffff;font:bold 15px/20px Arial,sans-serif;text-decoration:none;">Подтвердить почту</a></td></tr></table>
      <p style="margin:0;color:#7a8497;font:13px/1.6 Arial,sans-serif;">Если кнопка не работает, скопируйте ссылку:<br><a href="{{verificationUrl}}" style="color:#465d9f;word-break:break-all;">{{verificationUrl}}</a></p>
    $content$,
    E'Молитва Воина\n\nПодтвердите вашу почту\n\nСпасибо за регистрацию. Подтвердите адрес электронной почты:\n{{verificationUrl}}\n\nЕсли вы не регистрировались, просто проигнорируйте это письмо.',
    '["verificationUrl"]'::jsonb,
    '{"verificationUrl":{"type":"string","format":"url","maxLength":2048}}'::jsonb
  ),
  (
    'identity.password-reset', 'ru', 'Восстановление доступа к аккаунту',
    'Восстановление доступа к аккаунту', 'Используйте безопасную ссылку для создания нового пароля.',
    'Безопасность', 'Восстановление доступа',
    $content$
      <p style="margin:0 0 24px;color:#4f596b;font:16px/1.65 Arial,sans-serif;">Мы получили запрос на восстановление доступа. Перейдите по ссылке ниже и задайте новый пароль.</p>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td align="center" style="padding:4px 0 26px;"><a href="{{resetUrl}}" target="_blank" style="display:inline-block;padding:14px 26px;border-radius:8px;background:#465d9f;color:#ffffff;font:bold 15px/20px Arial,sans-serif;text-decoration:none;">Создать новый пароль</a></td></tr></table>
      <p style="margin:0;color:#7a8497;font:13px/1.6 Arial,sans-serif;">Если кнопка не работает, скопируйте ссылку:<br><a href="{{resetUrl}}" style="color:#465d9f;word-break:break-all;">{{resetUrl}}</a></p>
    $content$,
    E'Молитва Воина\n\nВосстановление доступа\n\nПерейдите по ссылке и задайте новый пароль:\n{{resetUrl}}\n\nЕсли вы не запрашивали восстановление, проигнорируйте письмо.',
    '["resetUrl"]'::jsonb,
    '{"resetUrl":{"type":"string","format":"url","maxLength":2048}}'::jsonb
  ),
  (
    'identity.email-change', 'ru', 'Подтверждение нового адреса электронной почты',
    'Подтвердите новый адрес электронной почты', 'Подтвердите изменение адреса электронной почты.',
    'Настройки аккаунта', 'Подтвердите новый адрес',
    $content$
      <p style="margin:0 0 24px;color:#4f596b;font:16px/1.65 Arial,sans-serif;">Для завершения изменения адреса электронной почты подтвердите новый адрес по кнопке ниже.</p>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td align="center" style="padding:4px 0 26px;"><a href="{{confirmUrl}}" target="_blank" style="display:inline-block;padding:14px 26px;border-radius:8px;background:#465d9f;color:#ffffff;font:bold 15px/20px Arial,sans-serif;text-decoration:none;">Подтвердить адрес</a></td></tr></table>
      <p style="margin:0;color:#7a8497;font:13px/1.6 Arial,sans-serif;">Прямая ссылка:<br><a href="{{confirmUrl}}" style="color:#465d9f;word-break:break-all;">{{confirmUrl}}</a></p>
    $content$,
    E'Молитва Воина\n\nПодтвердите новый адрес электронной почты:\n{{confirmUrl}}\n\nЕсли вы не меняли адрес, не переходите по ссылке и обратитесь в поддержку.',
    '["confirmUrl"]'::jsonb,
    '{"confirmUrl":{"type":"string","format":"url","maxLength":2048}}'::jsonb
  ),
  (
    'identity.' || 'account-invitation', 'ru', 'Приглашение пользователя в сервис',
    'Вас пригласили в «Молитву Воина»', 'Примите приглашение и завершите создание аккаунта.',
    'Приглашение', 'Добро пожаловать',
    $content$
      <p style="margin:0 0 24px;color:#4f596b;font:16px/1.65 Arial,sans-serif;">Для вас создан аккаунт в сервисе совместных молитв. Примите приглашение и установите пароль для входа.</p>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td align="center" style="padding:4px 0 26px;"><a href="{{invitationUrl}}" target="_blank" style="display:inline-block;padding:14px 26px;border-radius:8px;background:#465d9f;color:#ffffff;font:bold 15px/20px Arial,sans-serif;text-decoration:none;">Принять приглашение</a></td></tr></table>
      <p style="margin:0;color:#7a8497;font:13px/1.6 Arial,sans-serif;">Прямая ссылка:<br><a href="{{invitationUrl}}" style="color:#465d9f;word-break:break-all;">{{invitationUrl}}</a></p>
    $content$,
    E'Молитва Воина\n\nВас пригласили в сервис совместных молитв.\n\nПримите приглашение и установите пароль:\n{{invitationUrl}}',
    '["invitationUrl"]'::jsonb,
    '{"invitationUrl":{"type":"string","format":"url","maxLength":2048}}'::jsonb
  ),
  (
    'identity.' || 'security-status-changed', 'ru', 'Уведомление об изменении статуса аккаунта',
    'Статус вашего аккаунта изменён', 'Важное уведомление безопасности.',
    'Безопасность аккаунта', 'Статус аккаунта изменён',
    $content$
      <p style="margin:0 0 24px;color:#4f596b;font:16px/1.65 Arial,sans-serif;">Администратор изменил состояние вашего аккаунта.</p>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 24px;border:1px solid #dfe4ee;border-radius:10px;background:#f8f9fc;"><tr><td style="padding:14px 18px;color:#7a8497;font:13px/1.5 Arial,sans-serif;">Новый статус</td></tr><tr><td style="padding:0 18px 16px;color:#303744;font:bold 16px/1.5 Arial,sans-serif;">{{status}}</td></tr><tr><td style="padding:14px 18px 4px;border-top:1px solid #dfe4ee;color:#7a8497;font:13px/1.5 Arial,sans-serif;">Причина</td></tr><tr><td style="padding:0 18px 16px;color:#4f596b;font:15px/1.6 Arial,sans-serif;">{{reason}}</td></tr></table>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td align="center"><a href="https://molitvavoina.ru/" target="_blank" style="display:inline-block;padding:14px 26px;border-radius:8px;background:#465d9f;color:#ffffff;font:bold 15px/20px Arial,sans-serif;text-decoration:none;">Открыть личный кабинет</a></td></tr></table>
    $content$,
    E'Молитва Воина\n\nСтатус вашего аккаунта изменён.\n\nНовый статус: {{status}}\nПричина: {{reason}}\n\nЛичный кабинет: https://molitvavoina.ru/',
    '["status","reason"]'::jsonb,
    '{"status":{"type":"string","maxLength":50},"reason":{"type":"string","maxLength":2000}}'::jsonb
  ),
  (
    'identity.' || 'account-review-decision', 'ru', 'Решение по проверке аккаунта',
    'Принято решение по вашей регистрации', 'Проверка регистрационных данных завершена.',
    'Проверка аккаунта', 'Решение по регистрации',
    $content$
      <p style="margin:0 0 24px;color:#4f596b;font:16px/1.65 Arial,sans-serif;">Проверка данных аккаунта священнослужителя или храма завершена.</p>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 24px;border:1px solid #dfe4ee;border-radius:10px;background:#f8f9fc;"><tr><td style="padding:14px 18px;color:#7a8497;font:13px/1.5 Arial,sans-serif;">Решение</td></tr><tr><td style="padding:0 18px 16px;color:#303744;font:bold 16px/1.5 Arial,sans-serif;">{{decision}}</td></tr><tr><td style="padding:14px 18px 4px;border-top:1px solid #dfe4ee;color:#7a8497;font:13px/1.5 Arial,sans-serif;">Комментарий</td></tr><tr><td style="padding:0 18px 16px;color:#4f596b;font:15px/1.6 Arial,sans-serif;">{{reason}}</td></tr></table>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td align="center"><a href="https://molitvavoina.ru/" target="_blank" style="display:inline-block;padding:14px 26px;border-radius:8px;background:#465d9f;color:#ffffff;font:bold 15px/20px Arial,sans-serif;text-decoration:none;">Открыть личный кабинет</a></td></tr></table>
    $content$,
    E'Молитва Воина\n\nПроверка регистрационных данных завершена.\n\nРешение: {{decision}}\nКомментарий: {{reason}}\n\nЛичный кабинет: https://molitvavoina.ru/',
    '["decision","reason"]'::jsonb,
    '{"decision":{"type":"string","maxLength":50},"reason":{"type":"string","maxLength":2000}}'::jsonb
  ),
  (
    'prayer.session-reminder', 'ru', 'Напоминание о начале молитвы',
    'Молитва начнётся через 5 минут', 'Напоминание о запланированной совместной молитве.',
    'Напоминание', 'Скоро начинаем',
    $content$
      <p style="margin:0 0 24px;color:#4f596b;font:16px/1.65 Arial,sans-serif;">Запланированная молитва начнётся в течение 5 минут. Подготовьтесь и перейдите к молитве заранее.</p>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 24px;border:1px solid #dfe4ee;border-radius:10px;background:#f8f9fc;"><tr><td style="padding:16px 18px;color:#7a8497;font:13px/1.5 Arial,sans-serif;">Начало</td><td align="right" style="padding:16px 18px;color:#303744;font:bold 15px/1.5 Arial,sans-serif;">{{plannedAt}}</td></tr><tr><td style="padding:16px 18px;border-top:1px solid #dfe4ee;color:#7a8497;font:13px/1.5 Arial,sans-serif;">Номер молитвы</td><td align="right" style="padding:16px 18px;border-top:1px solid #dfe4ee;color:#303744;font:15px/1.5 Arial,sans-serif;">{{sessionId}}</td></tr></table>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td align="center"><a href="https://molitvavoina.ru/sessions/{{sessionId}}" target="_blank" style="display:inline-block;padding:14px 26px;border-radius:8px;background:#465d9f;color:#ffffff;font:bold 15px/20px Arial,sans-serif;text-decoration:none;">Перейти к молитве</a></td></tr></table>
    $content$,
    E'Молитва Воина\n\nМолитва начнётся через 5 минут.\n\nНачало: {{plannedAt}}\nНомер молитвы: {{sessionId}}\n\nПерейти к молитве: https://molitvavoina.ru/sessions/{{sessionId}}',
    '["sessionId","contentRevision","plannedAt"]'::jsonb,
    '{"sessionId":{"type":"string","maxLength":32},"contentRevision":{"type":"number"},"plannedAt":{"type":"string","maxLength":64}}'::jsonb
  ),
  (
    'prayer.session-started', 'ru', 'Уведомление о начале молитвы',
    'Молитва началась — присоединяйтесь', 'Совместная молитва уже началась.',
    'Молитва началась', 'Присоединяйтесь прямо сейчас',
    $content$
      <p style="margin:0 0 24px;color:#4f596b;font:16px/1.65 Arial,sans-serif;">Совместная молитва уже началась. Нажмите кнопку ниже, чтобы сразу открыть её в браузере.</p>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 24px;border:1px solid #dfe4ee;border-radius:10px;background:#f8f9fc;"><tr><td style="padding:16px 18px;color:#7a8497;font:13px/1.5 Arial,sans-serif;">Начало</td><td align="right" style="padding:16px 18px;color:#303744;font:bold 15px/1.5 Arial,sans-serif;">{{startedAt}}</td></tr><tr><td style="padding:16px 18px;border-top:1px solid #dfe4ee;color:#7a8497;font:13px/1.5 Arial,sans-serif;">Номер молитвы</td><td align="right" style="padding:16px 18px;border-top:1px solid #dfe4ee;color:#303744;font:15px/1.5 Arial,sans-serif;">{{sessionId}}</td></tr></table>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td align="center"><a href="https://molitvavoina.ru/sessions/{{sessionId}}" target="_blank" style="display:inline-block;padding:15px 28px;border-radius:8px;background:#465d9f;color:#ffffff;font:bold 16px/20px Arial,sans-serif;text-decoration:none;">Перейти к молитве</a></td></tr></table>
    $content$,
    E'Молитва Воина\n\nМолитва началась. Вы можете присоединиться прямо сейчас.\n\nНачало: {{startedAt}}\nНомер молитвы: {{sessionId}}\n\nПерейти к молитве: https://molitvavoina.ru/sessions/{{sessionId}}',
    '["sessionId","contentRevision","startedAt"]'::jsonb,
    '{"sessionId":{"type":"string","maxLength":32},"contentRevision":{"type":"number"},"startedAt":{"type":"string","maxLength":64}}'::jsonb
  ),
  (
    'prayer.session-changed', 'ru', 'Изменение параметров молитвы',
    'Параметры молитвы изменились', 'Обновлена молитва, на которую вы подписаны.',
    'Обновление', 'Параметры молитвы изменились',
    $content$
      <p style="margin:0 0 24px;color:#4f596b;font:16px/1.65 Arial,sans-serif;">Организатор изменил параметры молитвы, участником которой вы являетесь.</p>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 24px;border:1px solid #dfe4ee;border-radius:10px;background:#f8f9fc;"><tr><td style="padding:16px 18px;color:#7a8497;font:13px/1.5 Arial,sans-serif;">Номер молитвы</td><td align="right" style="padding:16px 18px;color:#303744;font:15px/1.5 Arial,sans-serif;">{{sessionId}}</td></tr><tr><td colspan="2" style="padding:16px 18px;border-top:1px solid #dfe4ee;color:#4f596b;font:15px/1.6 Arial,sans-serif;">{{reason}}</td></tr></table>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td align="center"><a href="https://molitvavoina.ru/sessions/{{sessionId}}" target="_blank" style="display:inline-block;padding:14px 26px;border-radius:8px;background:#465d9f;color:#ffffff;font:bold 15px/20px Arial,sans-serif;text-decoration:none;">Открыть молитву</a></td></tr></table>
    $content$,
    E'Молитва Воина\n\nПараметры молитвы изменились.\n\nНомер молитвы: {{sessionId}}\nВерсия: {{contentRevision}}\nПричина изменения: {{reason}}\n\nОткрыть молитву: https://molitvavoina.ru/sessions/{{sessionId}}',
    '["sessionId","contentRevision","reason"]'::jsonb,
    '{"sessionId":{"type":"string","maxLength":32},"contentRevision":{"type":"number"},"reason":{"type":"string","maxLength":100}}'::jsonb
  ),
  (
    'prayer.approval-requested', 'ru', 'Запрос благословения молитвы',
    'Требуется рассмотреть запрос на молитву', 'Поступил новый запрос на благословение молитвы.',
    'Модерация', 'Требуется ваше решение',
    $content$
      <p style="margin:0 0 24px;color:#4f596b;font:16px/1.65 Arial,sans-serif;">Вам назначен запрос на благословение запланированной молитвы.</p>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 24px;border:1px solid #dfe4ee;border-radius:10px;background:#f8f9fc;"><tr><td style="padding:16px 18px;color:#7a8497;font:13px/1.5 Arial,sans-serif;">Номер молитвы</td><td align="right" style="padding:16px 18px;color:#303744;font:15px/1.5 Arial,sans-serif;">{{sessionId}}</td></tr><tr><td style="padding:16px 18px;border-top:1px solid #dfe4ee;color:#7a8497;font:13px/1.5 Arial,sans-serif;">Номер запроса</td><td align="right" style="padding:16px 18px;border-top:1px solid #dfe4ee;color:#303744;font:bold 15px/1.5 Arial,sans-serif;">{{requestNumber}}</td></tr></table>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td align="center"><a href="https://molitvavoina.ru/sessions/{{sessionId}}" target="_blank" style="display:inline-block;padding:14px 26px;border-radius:8px;background:#465d9f;color:#ffffff;font:bold 15px/20px Arial,sans-serif;text-decoration:none;">Рассмотреть запрос</a></td></tr></table>
    $content$,
    E'Молитва Воина\n\nТребуется рассмотреть запрос на молитву.\n\nНомер молитвы: {{sessionId}}\nНомер запроса: {{requestNumber}}\nВерсия: {{contentRevision}}\n\nРассмотреть запрос: https://molitvavoina.ru/sessions/{{sessionId}}',
    '["sessionId","contentRevision","requestNumber"]'::jsonb,
    '{"sessionId":{"type":"string","maxLength":32},"contentRevision":{"type":"number"},"requestNumber":{"type":"number"}}'::jsonb
  ),
  (
    'prayer.approval-decided', 'ru', 'Решение по запросу на молитву',
    'Принято решение по запросу на молитву', 'Проверка запроса на молитву завершена.',
    'Модерация', 'Решение принято',
    $content$
      <p style="margin:0 0 24px;color:#4f596b;font:16px/1.65 Arial,sans-serif;">Проверка вашего запроса на молитву завершена.</p>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 24px;border:1px solid #dfe4ee;border-radius:10px;background:#f8f9fc;"><tr><td style="padding:16px 18px;color:#7a8497;font:13px/1.5 Arial,sans-serif;">Номер молитвы</td><td align="right" style="padding:16px 18px;color:#303744;font:15px/1.5 Arial,sans-serif;">{{sessionId}}</td></tr><tr><td style="padding:16px 18px;border-top:1px solid #dfe4ee;color:#7a8497;font:13px/1.5 Arial,sans-serif;">Решение</td><td align="right" style="padding:16px 18px;border-top:1px solid #dfe4ee;color:#303744;font:bold 15px/1.5 Arial,sans-serif;">{{decision}}</td></tr><tr><td colspan="2" style="padding:16px 18px;border-top:1px solid #dfe4ee;color:#4f596b;font:15px/1.6 Arial,sans-serif;">{{reason}}</td></tr></table>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td align="center"><a href="https://molitvavoina.ru/sessions/{{sessionId}}" target="_blank" style="display:inline-block;padding:14px 26px;border-radius:8px;background:#465d9f;color:#ffffff;font:bold 15px/20px Arial,sans-serif;text-decoration:none;">Открыть молитву</a></td></tr></table>
    $content$,
    E'Молитва Воина\n\nПроверка запроса на молитву завершена.\n\nНомер молитвы: {{sessionId}}\nНомер запроса: {{requestNumber}}\nРешение: {{decision}}\nПричина: {{reason}}\nВерсия: {{contentRevision}}\n\nОткрыть молитву: https://molitvavoina.ru/sessions/{{sessionId}}',
    '["sessionId","contentRevision","requestNumber","decision","reason"]'::jsonb,
    '{"sessionId":{"type":"string","maxLength":32},"contentRevision":{"type":"number"},"requestNumber":{"type":"number"},"decision":{"type":"string","maxLength":50},"reason":{"type":"string","maxLength":2000}}'::jsonb
  )
),
prepared AS (
  SELECT
    td.code,
    td.locale,
    td.name,
    td.subject,
    (
      $html$<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>$html$ || td.subject || $html$</title><style>@media only screen and (max-width:620px){.email-shell{width:100%!important}.email-pad{padding-left:22px!important;padding-right:22px!important}.email-title{font-size:30px!important;line-height:1.12!important}}</style></head>
<body style="margin:0;padding:0;background:#f4f6fb;color:#303744;"><div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">$html$ || td.preheader || $html$</div><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;background:#f4f6fb;"><tr><td align="center" style="padding:32px 12px;"><table role="presentation" class="email-shell" cellpadding="0" cellspacing="0" border="0" width="600" style="width:600px;max-width:600px;border:1px solid #dfe4ee;border-radius:18px;background:#ffffff;overflow:hidden;"><tr><td class="email-pad" style="padding:24px 38px;background:#465d9f;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td width="48" valign="middle"><div style="width:40px;height:40px;border:1px solid rgba(255,255,255,.55);border-radius:50%;color:#ffffff;font:26px/40px Georgia,serif;text-align:center;">†</div></td><td valign="middle" style="padding-left:12px;"><div style="color:#ffffff;font:bold 22px/1.15 Georgia,'Times New Roman',serif;">Молитва Воина</div><div style="padding-top:3px;color:#e8edff;font:bold 9px/1.3 Arial,sans-serif;letter-spacing:1.2px;text-transform:uppercase;">Вместе в молитве</div></td></tr></table></td></tr><tr><td class="email-pad" style="padding:38px 38px 10px;color:#465d9f;font:bold 11px/1.4 Arial,sans-serif;letter-spacing:1.5px;text-transform:uppercase;">$html$ || td.eyebrow || $html$</td></tr><tr><td class="email-pad email-title" style="padding:0 38px 22px;color:#303744;font:bold 36px/1.1 Georgia,'Times New Roman',serif;">$html$ || td.title || $html$</td></tr><tr><td class="email-pad" style="padding:0 38px 38px;">$html$ || td.content_html || $html$</td></tr><tr><td class="email-pad" style="padding:22px 38px;border-top:1px solid #e6eaf2;background:#f8f9fc;color:#7a8497;font:12px/1.6 Arial,sans-serif;">Это служебное письмо сервиса «Молитва Воина». Пожалуйста, не отвечайте на него.<br>Если действие запрашивали не вы, проигнорируйте письмо или обратитесь в поддержку.</td></tr></table></td></tr></table></body></html>$html$
    ) AS body_html,
    td.body_text,
    td.allowed_variables,
    td.variable_schema
  FROM template_data td
)
INSERT INTO content.email_templates (
  code, locale, version, name, subject, body_html, body_text,
  allowed_variables, variable_schema, is_active, created_by_user_id
)
SELECT code, locale, 1, name, subject, body_html, body_text,
       allowed_variables, variable_schema, TRUE, 0
FROM prepared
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
