# Сервис Content

Микросервис контента проекта «Молитва Мира»: молитвослов, библиотека и файлы, CMS/SEO,
юридические документы, контакты, очередь обращений, email-шаблоны и редакционный аудит.

## Технический baseline

- Node.js `22.14.0`, pnpm `10.15.1`;
- Prisma CLI и `@prisma/client` `6.19.3`;
- PostgreSQL `17.5-alpine`;
- Express `5.2.1`, Pino `10.3.1`, pino-http `11.0.0`;
- ESLint `9.35.0`, Prettier `3.6.2`.

Lockfile обязателен. Установка зависимостей выполняется только командой
`pnpm install --frozen-lockfile`.

## Быстрый запуск

Требуются Docker Engine и Docker Compose v2. Общая сеть создаётся отдельно и не удаляется
при `docker compose down` любого сервиса:

```powershell
docker network inspect molitva-backend 2>$null
if ($LASTEXITCODE -ne 0) {
  docker network create --driver bridge molitva-backend
}
Copy-Item .env.example .env
docker compose up -d --build
docker compose ps -a
```

После запуска доступны:

- API: `http://localhost:3002`;
- liveness: `GET /health`;
- readiness и отдельные dependency statuses: `GET /ready`;
- OpenAPI 3.1: `GET /openapi.yaml` или файл `openapi.yaml`;
- MinIO Console: `http://localhost:9001`.

Compose поднимает PostgreSQL, private MinIO bucket, ClamAV и Content. MinIO Console публикуется
только на loopback в локальном профиле и не должна иметь внешнего production route. Именованные volumes
`postgres_data`, `minio_data` и `clamav_data` сохраняются между запусками. API выполняет
только `prisma migrate deploy`, никогда `db push` или `migrate dev`.

## Идемпотентность MinIO init

`content-minio-init` сначала получает список пользователей и сведения о текущей policy.
Пользователь создаётся только при отсутствии, а `readwrite` назначается только тогда, когда
она ещё не назначена. Ошибки сети, credentials и неизвестной policy не подавляются.

Job пишет JSON-события `minio_init_started`, `bucket_ready`, `user_ready`, `policy_ready` и
`minio_init_completed` без секретов. После финальной записи контейнер остаётся доступным для
Docker discovery в течение `LOG_DISCOVERY_GRACE_SECONDS=10`. Успех определяется exit code `0`;
Compose ожидает `service_completed_successfully`.

Повторный smoke с уже созданными bucket, user и policy:

```powershell
docker compose up -d content-minio
docker compose run --rm content-minio-init
docker compose run --rm content-minio-init
docker compose logs content-minio-init
```

Оба запуска должны завершиться кодом `0` и вывести все пять этапов. Проверка состояния:

```powershell
docker compose exec content-minio mc alias set local http://localhost:9000 `
  "$env:MINIO_ROOT_USER" "$env:MINIO_ROOT_PASSWORD"
docker compose exec content-minio mc stat "local/$env:CONTENT_S3_BUCKET"
docker compose exec content-minio mc admin user info local "$env:CONTENT_S3_ACCESS_KEY" --json
```

## Локальная разработка и проверки

```powershell
pnpm install --frozen-lockfile
pnpm prisma:generate
pnpm prisma:validate
pnpm format:check
pnpm lint
pnpm test
pnpm test:integration
```

Обычный `pnpm test` не скрывает integration-тесты через skip: он запускает только локальный
suite. Integration suite вынесен в обязательную отдельную команду и без test DB завершается
ошибкой:

```powershell
$env:TEST_DATABASE_URL = "postgresql://postgres:postgres@localhost:5436/molitva"
pnpm test:integration
pnpm verify
```

## Контракты авторизации и интеграций

Публичный Content API допускает запрос без `Authorization` только на чтение. Предъявленный
Bearer JWT полностью проверяется; невалидный, истёкший или Prayer guest credential возвращает
`401` и не понижается до anonymous. DTO публичного ресурса одинаков для anonymous и ACTIVE user.

Административные запросы и `POST /api/v1/contact-requests` используют
`Authorization: Bearer <JWT>`. Мутации требуют свежего ACTIVE-контекста через централизованный
Identity client. Он строит `/internal/v1/auth/introspect` и `/internal/v1/users/{id}/context` от
единственного `IDENTITY_BASE_URL`. Content не имеет FK, relation или JOIN к Identity.

Для исходящих вызовов Identity Content выпускает RS256 service JWT. Ключ задаётся через
`CONTENT_SERVICE_PRIVATE_KEY` и `CONTENT_SERVICE_KEY_ID`; токен имеет `iss=molitva-services`,
`aud=identity-internal`, `sub=content`, `SERVICE_JWT_TTL_SECONDS=120` и endpoint-specific scope.
Статический `IDENTITY_SERVICE_TOKEN` разрешён только как development/test fallback.

Входящие internal business endpoints в production принимают короткоживущий Bearer service JWT
с `aud=content-internal`, разрешённым `sub` и отдельным JWKS URL для каждого доверенного subject
(`PRAYER_SERVICE_JWKS_URL`, `NOTIFICATIONS_SERVICE_JWKS_URL` или
`INTERNAL_SERVICE_JWKS_URLS_JSON`). Срок токена
не может превышать `SERVICE_JWT_MAX_TTL_SECONDS=300`. Статический `INTERNAL_SERVICE_TOKEN`,
совпадающий с Prayer `CONTENT_SERVICE_TOKEN`, работает только в development/test.

`/internal/metrics` использует отдельный `METRICS_BEARER_TOKEN`. User JWT и service JWT
business API там не принимаются. Публичный read rate limit в production выполняется API gateway;
startup требует `PUBLIC_READ_RATE_LIMIT_BACKEND=gateway`.

Канонические имена интеграций: `IDENTITY_BASE_URL`, `IDENTITY_ACCESS_JWKS_URL` и
`NOTIFICATION_BASE_URL`. Старые `JWKS_URL`, `IDENTITY_INTROSPECTION_URL`,
`IDENTITY_USER_CHECK_URL` и `NOTIFICATION_URL` поддерживаются один migration release с warning.
Одновременные несовпадающие старое и новое значения являются startup error.

Notifications принимает delivery по `POST /internal/v1/deliveries`. Content записывает команду в
локальный transactional outbox и считает её завершённой только после `202` или идемпотентного `200`.
`Idempotency-Key` равен UUID outbox event. Исходящий RS256 JWT имеет audience
`NOTIFICATIONS_SERVICE_AUDIENCE` и scope `notifications:deliver`; статический
`NOTIFICATION_SERVICE_TOKEN` допустим только локально.

Канонический renderer — `POST /internal/v1/notification-templates/{code}/render`. Он доступен только
`sub=notifications` со scope `content:notification-template:render`, принимает `locale`, опциональный
`expectedVersion` и строго проверяемые `variables`, возвращает `subject`, `html`, `text`, `version`.
Переменные экранируются, subject не допускает CR/LF, URL-переменные обязаны использовать HTTPS.

## Хранилище Content v8

Внутренний S3 endpoint задаётся `CONTENT_S3_INTERNAL_ENDPOINT`, а browser-facing endpoint для
presigned URL — `CONTENT_S3_PUBLIC_ENDPOINT`. Подпись строится сразу для исходного публичного host/path;
reverse proxy не должен переписывать их после выдачи URL. Bucket, region и отдельные credentials задаются
через `CONTENT_S3_BUCKET`, `CONTENT_S3_REGION`, `CONTENT_S3_ACCESS_KEY`,
`CONTENT_S3_SECRET_KEY`. Production требует HTTPS public endpoint, private bucket и включённую проверку
TLS-сертификата.

Upload session выдаёт server-owned key под `content/tmp/`, URL и обязательные signed headers
`Content-Type`/`x-amz-meta-sha256`. Завершение проверяет владельца, TTL, HEAD, размер, metadata checksum,
фактический SHA-256, magic MIME и ClamAV. Валидный объект копируется в `content/library/` и только затем
фиксируется как Asset. Невалидные и заражённые объекты помещаются в private `content/quarantine/`, а
cleanup выполняется durable outbox. Для `content/tmp/` и `content/quarantine/` init настраивает lifecycle;
maintenance дополнительно удаляет истёкшие sessions и ставит найденные orphan objects в deletion outbox.

## События RabbitMQ

Content публикует только allowlisted факты `content.item.published.v1`, `content.item.updated.v1`,
`content.item.unpublished.v1`, `content.item.deleted.v1` в durable topic exchange `molitva.events`.
`RABBITMQ_URL` в production обязан использовать `amqps://` и отдельные credentials Content. Сообщение
persistent, использует канонический envelope, а outbox завершается только после publisher confirm.
Payload ограничен `itemId`, `itemType`, `status`; email, тексты обращений, URL и секреты туда не попадают.
Повторная публикация следует at-least-once модели, consumer обязан дедуплицировать по `eventId`.

## Логи и наблюдаемость

API пишет JSON startup/shutdown events. `/ready` падает только при недоступности PostgreSQL или
неактуальной/неприменимой схеме, потому что тогда сервис не может надёжно принять работу. MinIO, ClamAV,
Notifications worker и Rabbit publisher отражаются как `degraded`: их временный сбой блокирует конкретную
операцию или увеличивает durable backlog, но не мешает принимать прочие запросы. Статусы и durations не
содержат URL и credentials. Все Compose workloads имеют
`logging.molitva.enabled=true`, `project=molitva-content` и отдельный `service` label.

После полного запуска нужно проверить authenticated `/internal/metrics`, Prometheus target
`content=up` и свежие Loki streams для `content`, `content-db`, `content-minio`,
`content-minio-init`, `content-clamav`.

Экспортируются HTTP-метрики и безопасные показатели upload/scan/quarantine/cleanup/orphans,
notification/event/storage outbox size/oldest age/retries, publisher confirms, template render и S3
operation latency/errors. В labels нет email, variables, текста обращения, object key или presigned URL.

## Проверка обновления PostgreSQL 16.4 → 17.5

Проверка выполняется только на копии данных, не на production volume:

1. Снять логический backup PostgreSQL 16.4 через `pg_dumpall` и зафиксировать checksum.
2. Создать новый пустой volume и контейнер `postgres:17.5-alpine` на отдельном loopback port.
3. Восстановить backup в PostgreSQL 17.5 и выполнить `ANALYZE`.
4. Выполнить `pnpm db:migrate:deploy` дважды; второй запуск обязан сообщить об отсутствии pending
   migrations и завершиться кодом `0`.
5. Запустить `pnpm test:integration`, сравнить количество доменных строк и выборочно проверить
   immutable workflow/event logs.
6. Удалять тестовую копию разрешается только после сохранения отчёта и checksum. Исходный volume
   PostgreSQL 16.4 не переиспользуется PostgreSQL 17.5 напрямую.

## Deployment runbook

1. Передать secrets через secret manager или Compose secrets; не использовать значения example.
2. Настроить Identity base/JWKS, публичный ключ Content в Identity и приватный ключ Content.
3. Настроить `CONTENT_S3_INTERNAL_ENDPOINT`, публичный HTTPS `CONTENT_S3_PUBLIC_ENDPOINT`, CAPTCHA,
   Notifications и `amqps://` RabbitMQ.
4. Сделать backup PostgreSQL и проверить сохранность MinIO volume/object replication.
5. Применить Content migrations отдельным deploy job командой `pnpm db:migrate:deploy`.
6. Развернуть API, дождаться успешного `/ready`, затем переключить трафик.
7. Проверить metrics, Prometheus/Loki, ошибки Identity/MinIO/ClamAV/Notifications/RabbitMQ, возраст и
   размер notification/event/deletion outbox.
8. При rollback откатить image приложения. Миграции назад автоматически не откатываются;
   используется заранее подготовленная forward-fix migration.

Завершение процесса по `SIGTERM` прекращает приём соединений, закрывает RabbitMQ channel/connection и
отключает Prisma. Event logs
защищены от `UPDATE` и `DELETE` триггерами базы.
