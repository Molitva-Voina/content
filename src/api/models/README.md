# Prisma-модели Content

Каждая управляемая таблица базы находится в отдельном `.prisma`-файле. Prisma загружает
каталог `src/api/models` как единую схему, поэтому relations не требуют imports.

- `schema.prisma` содержит generator и PostgreSQL datasource.
- `enums.prisma` содержит общие PostgreSQL enums.
- `migrations/0001_content_v3/migration.sql` содержит исходный authoritative DDL;
- `0002`–`0004` добавляют upload idempotency, обязательного владельца обращения и durable outbox;
- `0005_content_v8` добавляет locale/version/schema шаблонов и индекс channel-specific outbox worker.

Поля с окончанием `UserId` являются логическими ссылками на пользователей отдельного сервиса
Identity. Это только scalar IDs: Content не создаёт foreign keys, Prisma relations, joins или
migrations для таблиц Identity. Identity и permissions проверяются через JWT claims и Identity API.

Исходная migration использует возможности PostgreSQL, которые Prisma 6 не выражает в PSL:
CHECK constraints, partial/expression indexes, GIN full-text indexes, triggers и защиту
append-only event logs.

Основные команды:

```powershell
pnpm prisma:validate
pnpm prisma:generate
pnpm db:migrate:dev -- --name change-name
pnpm db:migrate:deploy
```

Content migrations автономны и требуют только Content PostgreSQL database. Доступ к базе
Identity не требуется.
