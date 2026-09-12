# Каталог событий Content

Версия каталога: 1. Владелец: `content`. Exchange: `molitva.events` (durable topic).

## Envelope

Все события имеют поля `eventId` (UUID), `eventType`, `eventVersion=1`, `occurredAt` (UTC ISO 8601),
`producer=content`, `correlationId`, nullable `causationId` и `payload`. Content публикует persistent
message и завершает outbox только после publisher confirm. Гарантия доставки — at least once.

## Разрешённые routing keys

| Routing key | Факт | Предполагаемые consumers |
|---|---|---|
| `content.item.published.v1` | Материал опубликован | Поиск, Monitoring, Notifications при наличии подписки |
| `content.item.updated.v1` | Материал изменён без смены публичности | Поиск, Monitoring |
| `content.item.unpublished.v1` | Материал снят с публикации | Поиск, Monitoring |
| `content.item.deleted.v1` | Черновик или материал удалён | Поиск, Monitoring |

Payload всех четырёх событий имеет только строки `itemId`, `itemType` и nullable `status`. Бинарные данные,
presigned URL, object key, email, контактные сообщения, пользовательские тексты, access/service tokens и
credentials запрещены. Runtime allowlist отклоняет иной routing key или дополнительное поле payload до
записи события.

Совместимые изменения v1 могут только добавлять опциональные поля после обновления runtime allowlist,
схемы и подтверждения consumers. Переименование, удаление, смена типа или семантики требует `.v2` и
параллельного периода миграции consumer.
