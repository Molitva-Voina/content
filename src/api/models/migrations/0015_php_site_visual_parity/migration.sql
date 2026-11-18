CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$
DECLARE
  parity_content JSONB := $content$
  {
    "header": {
      "brand": "МолитваВоина",
      "logoAssetId": null,
      "navigation": [
        {"id":"about","label":"О проекте","href":"#about"},
        {"id":"how","label":"Как это работает","href":"#how"},
        {"id":"community","label":"Сообщество","href":"#community"},
        {"id":"spiritual","label":"Духовная основа","href":"#spiritual"},
        {"id":"contacts","label":"Контакты","href":"#contacts"}
      ]
    },
    "hero": {
      "title": "Место общей молитвы, единства и духовной поддержки",
      "subtitle": "Объединяйтесь в вере, поддерживайте друг друга и обращайтесь к Господу в едином духовном делании — находясь в разных уголках мира.",
      "backgroundAssetId": null,
      "actions": [
        {"id":"start","label":"Начать молитву","href":"#login"},
        {"id":"about","label":"Узнать больше","href":"#about"}
      ]
    },
    "about": {
      "title": "Когда молитва объединяет",
      "body": "В жизни каждого человека наступают моменты, когда особенно важно обратиться к Богу — с благодарностью, просьбой или покаянием. Но не всегда есть возможность быть рядом с близкими или собраться вместе в храме.",
      "imageAssetId": null
    },
    "features": {
      "title": "Всё для совместной молитвы",
      "items": [
        {"id":"create","title":"Создавайте молитвы","body":"Запускайте онлайн-молитвы в прямом эфире или планируйте их на определённое время. Аудиоконференция и чат — всё в одном месте."},
        {"id":"invite","title":"Приглашайте участников","body":"Приглашайте к участию родных, друзей или всех желающих. Молитвы могут быть открытыми для всех или частными — для узкого круга."},
        {"id":"text","title":"Выбирайте текст молитвы","body":"Подбирайте текст молитвы в соответствии с церковной традицией — в полном согласии с православным календарём и уставом."},
        {"id":"intention","title":"Указывайте намерение","body":"Определяйте цель молитвы — о здравии, упокоении, помощи в жизненных обстоятельствах или благодарение."},
        {"id":"join","title":"Присоединяйтесь","body":"Находите уже запланированные молитвы и участвуйте в них. Будьте вместе в вере, даже находясь далеко друг от друга."},
        {"id":"clergy","title":"Благословение священнослужителей","body":"Зарегистрированные священнослужители доступны на платформе. При желании вы можете обратиться к ним за благословением и духовным советом."}
      ]
    },
    "community": {
      "title": "Больше, чем просто молитва",
      "body": "Проект даёт возможность быть частью живой общины верующих",
      "imageAssetId": null,
      "actions": [],
      "items": [
        {"id":"groups","title":"Сообщества по интересам","body":"Создавайте и присоединяйтесь к группам по духовным темам, объединяйте единомышленников для совместного делания."},
        {"id":"stories","title":"Размышления и свидетельства","body":"Делитесь духовными размышлениями, свидетельствами и просьбами о молитве с другими участниками проекта."},
        {"id":"messages","title":"Личные беседы","body":"Общайтесь в личных беседах, поддерживайте друг друга в вере и укрепляйте братские связи."}
      ]
    },
    "spiritual": {
      "title": "Верность традициям",
      "body": "Мы стремимся сохранить уважение к традициям Православной Церкви, понимая, что никакая онлайн-встреча не заменяет участия в Таинствах и живого присутствия в храме.",
      "items": []
    },
    "cta": {
      "title": "Где двое или трое собраны во имя Моё, там Я посреди них",
      "body": "Присоединяйтесь к общей молитве, поддерживайте друг друга и укрепляйтесь в вере.",
      "backgroundAssetId": null,
      "actions": [
        {"id":"register","label":"Зарегистрироваться","href":"#register"},
        {"id":"create","label":"Создать молитву","href":"#login"}
      ]
    },
    "contacts": {
      "title": "Свяжитесь с нами",
      "body": "Если у вас возникли вопросы, предложения или вам нужна техническая помощь в использовании сервиса, наша команда всегда на связи.",
      "showContactChannels": true
    },
    "footer": {
      "brand": "МолитваВоина",
      "copyright": "Все права защищены",
      "navigation": []
    }
  }
  $content$::jsonb;
  page_row RECORD;
  source_row RECORD;
  new_document JSONB;
  new_checksum TEXT;
  new_revision_id BIGINT;
  new_revision_number INTEGER;
  audit_actor BIGINT;
BEGIN
  FOR page_row IN
    SELECT page.*
    FROM content.pages AS page
    JOIN content.seo_domains AS domain ON domain.id = page.domain_id
    WHERE LOWER(domain.domain_name) = 'molitvavoina.ru'
      AND page.slug = 'landing'
      AND page.published_revision_id IS NOT NULL
  LOOP
    SELECT * INTO source_row
    FROM content.page_revisions
    WHERE id = page_row.published_revision_id
    FOR UPDATE;

    IF source_row.schema_version <> 2 OR source_row.document->>'schemaVersion' <> '2' THEN
      CONTINUE;
    END IF;

    new_document := source_row.document;

    IF new_document #>> '{content,header,brand}' IN ('Молитва Воина', 'МолитваВоина') THEN
      new_document := jsonb_set(new_document, '{content,header,brand}', parity_content #> '{header,brand}');
    END IF;
    IF COALESCE(new_document #> '{content,header,navigation}', '[]'::jsonb) = '[]'::jsonb THEN
      new_document := jsonb_set(new_document, '{content,header,navigation}', parity_content #> '{header,navigation}');
    END IF;
    IF new_document #>> '{content,hero,title}' IN ('Молитва Воина', 'Молитва Мира') THEN
      new_document := jsonb_set(new_document, '{content,hero,title}', parity_content #> '{hero,title}');
    END IF;
    IF COALESCE(new_document #>> '{content,hero,subtitle}', '') = '' THEN
      new_document := jsonb_set(new_document, '{content,hero,subtitle}', parity_content #> '{hero,subtitle}');
    END IF;
    IF COALESCE(new_document #> '{content,hero,actions}', '[]'::jsonb) = '[]'::jsonb THEN
      new_document := jsonb_set(new_document, '{content,hero,actions}', parity_content #> '{hero,actions}');
    END IF;
    IF new_document #>> '{content,about,title}' IN ('О проекте', 'Когда молитва объединяет') THEN
      new_document := jsonb_set(new_document, '{content,about,title}', parity_content #> '{about,title}');
    END IF;
    IF new_document #>> '{content,about,body}' IN ('Информация о проекте', 'Описание', '') THEN
      new_document := jsonb_set(new_document, '{content,about,body}', parity_content #> '{about,body}');
    END IF;
    IF new_document #>> '{content,features,title}' IN ('Возможности', 'Всё для совместной молитвы') THEN
      new_document := jsonb_set(new_document, '{content,features,title}', parity_content #> '{features,title}');
    END IF;
    IF COALESCE(new_document #> '{content,features,items}', '[]'::jsonb) = '[]'::jsonb THEN
      new_document := jsonb_set(new_document, '{content,features,items}', parity_content #> '{features,items}');
    END IF;
    IF new_document #>> '{content,community,title}' IN ('Сообщество', 'Больше, чем просто молитва') THEN
      new_document := jsonb_set(new_document, '{content,community,title}', parity_content #> '{community,title}');
    END IF;
    IF new_document #>> '{content,community,body}' IN ('Присоединяйтесь к сообществу', 'Присоединяйтесь к молитвенному сообществу', 'Проект даёт возможность быть частью живой общины верующих') THEN
      new_document := jsonb_set(new_document, '{content,community,body}', parity_content #> '{community,body}');
    END IF;
    IF COALESCE(new_document #> '{content,community,items}', '[]'::jsonb) = '[]'::jsonb THEN
      new_document := jsonb_set(new_document, '{content,community,items}', parity_content #> '{community,items}', true);
    END IF;
    IF new_document #>> '{content,spiritual,title}' IN ('Духовная жизнь', 'Верность традициям') THEN
      new_document := jsonb_set(new_document, '{content,spiritual,title}', parity_content #> '{spiritual,title}');
    END IF;
    IF new_document #>> '{content,spiritual,body}' IN ('Материалы для духовной жизни', '') THEN
      new_document := jsonb_set(new_document, '{content,spiritual,body}', parity_content #> '{spiritual,body}');
    END IF;
    IF new_document #>> '{content,cta,title}' IN ('Присоединиться', 'Где двое или трое собраны во имя Моё, там Я посреди них') THEN
      new_document := jsonb_set(new_document, '{content,cta,title}', parity_content #> '{cta,title}');
    END IF;
    IF new_document #>> '{content,cta,body}' IN ('Станьте частью сообщества', '') THEN
      new_document := jsonb_set(new_document, '{content,cta,body}', parity_content #> '{cta,body}');
    END IF;
    IF COALESCE(new_document #> '{content,cta,actions}', '[]'::jsonb) = '[]'::jsonb THEN
      new_document := jsonb_set(new_document, '{content,cta,actions}', parity_content #> '{cta,actions}');
    END IF;
    IF new_document #>> '{content,contacts,title}' IN ('Контакты', 'Свяжитесь с нами') THEN
      new_document := jsonb_set(new_document, '{content,contacts,title}', parity_content #> '{contacts,title}');
    END IF;
    IF COALESCE(new_document #>> '{content,contacts,body}', '') = '' THEN
      new_document := jsonb_set(new_document, '{content,contacts,body}', parity_content #> '{contacts,body}');
    END IF;
    IF new_document #>> '{content,footer,brand}' IN ('Молитва Воина', 'МолитваВоина') THEN
      new_document := jsonb_set(new_document, '{content,footer,brand}', parity_content #> '{footer,brand}');
    END IF;
    IF new_document #>> '{content,footer,copyright}' IN ('Молитва Воина', 'Все права защищены') THEN
      new_document := jsonb_set(new_document, '{content,footer,copyright}', parity_content #> '{footer,copyright}');
    END IF;

    IF new_document = source_row.document THEN
      CONTINUE;
    END IF;

    new_checksum := encode(
      digest(
        convert_to(
          '{"document":' || content.jsonb_canonical(new_document) ||
          ',"seo":' || content.jsonb_canonical(source_row.seo) || '}',
          'UTF8'
        ),
        'sha256'
      ),
      'hex'
    );

    SELECT COALESCE(MAX(revision_number), 0) + 1
      INTO new_revision_number
      FROM content.page_revisions
      WHERE page_id = page_row.id;

    UPDATE content.page_revisions SET status = 'archived' WHERE id = source_row.id;

    INSERT INTO content.page_revisions (
      page_id, revision_number, schema_version, status, document, seo,
      based_on_revision_id, checksum, version, created_by_user_id,
      updated_by_user_id, published_by_user_id, published_at
    ) VALUES (
      page_row.id, new_revision_number, 2, 'published', new_document, source_row.seo,
      source_row.id, new_checksum, 1, source_row.created_by_user_id,
      source_row.updated_by_user_id, COALESCE(source_row.published_by_user_id, page_row.published_by_user_id),
      CURRENT_TIMESTAMP
    ) RETURNING id INTO new_revision_id;

    INSERT INTO content.page_revision_assets (revision_id, asset_id)
      SELECT new_revision_id, asset_id
      FROM content.page_revision_assets
      WHERE revision_id = source_row.id
      ON CONFLICT DO NOTHING;

    UPDATE content.pages
      SET published_revision_id = new_revision_id,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = page_row.id;

    INSERT INTO content.landing_document_migrations (
      page_id, source_revision_id, target_revision_id, source_checksum,
      target_checksum, migration_version, original_document
    ) VALUES (
      page_row.id, source_row.id, new_revision_id, source_row.checksum,
      new_checksum, 'php-site-parity-v1', source_row.document
    );
  END LOOP;

  SELECT COALESCE(MIN(created_by_user_id), 0) INTO audit_actor FROM content.pages;

  INSERT INTO content.contact_channels (
    channel_type, label, value, is_primary, is_active, sort_order, created_by_user_id
  )
  SELECT 'phone'::content.contact_channel_type, 'Телефон', '+7 (000) 000-00-00', TRUE, TRUE, 10, audit_actor
  WHERE NOT EXISTS (
    SELECT 1 FROM content.contact_channels WHERE channel_type = 'phone' AND is_active = TRUE
  );

  INSERT INTO content.contact_channels (
    channel_type, label, value, is_primary, is_active, sort_order, created_by_user_id
  )
  SELECT 'email'::content.contact_channel_type, 'Электронная почта', 'info@molitvavoina.ru', TRUE, TRUE, 20, audit_actor
  WHERE NOT EXISTS (
    SELECT 1 FROM content.contact_channels WHERE channel_type = 'email' AND is_active = TRUE
  );
END;
$$;

COMMENT ON TABLE content.landing_document_migrations IS
  'Immutable audit linking landing revisions across schema and PHP visual-parity migrations.';
