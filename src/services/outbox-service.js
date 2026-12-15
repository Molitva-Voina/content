const repo = require("../repositories/content-repository");
const storage = require("../integrations/object-storage-client");
const notifications = require("../integrations/notification-client");
const rabbitmq = require("../integrations/rabbitmq-client");
const settings = require("../config/settings");
const { logger } = require("../config/logger");
const telemetry = require("./telemetry-service");

function record(tx, topic, payload, eventId) {
  return repo.create(
    "outboxEvent",
    { data: { topic, payload, ...(eventId ? { eventId } : {}) } },
    tx,
  );
}

function envelope(eventType, payload, context = {}) {
  return {
    eventId: context.eventId ?? require("node:crypto").randomUUID(),
    eventType,
    eventVersion: 1,
    occurredAt: (context.occurredAt ?? new Date()).toISOString(),
    producer: "content",
    correlationId: context.correlationId ?? require("node:crypto").randomUUID(),
    causationId: context.causationId ?? null,
    payload,
  };
}

function recordDomainEvent(tx, routingKey, payload, context = {}) {
  const allowedRoutingKeys = new Set([
    "content.item.published.v1",
    "content.item.updated.v1",
    "content.item.unpublished.v1",
    "content.item.deleted.v1",
  ]);
  if (!allowedRoutingKeys.has(routingKey))
    throw new Error(`Content event type is not allowlisted: ${routingKey}`);
  const payloadKeys = Object.keys(payload).sort();
  if (
    JSON.stringify(payloadKeys) !==
    JSON.stringify(["itemId", "itemType", "status"])
  )
    throw new Error("Content event payload contains non-public fields");
  const eventType = routingKey.replace(/\.v1$/, "");
  const event = envelope(eventType, payload, context);
  return record(tx, `rabbitmq:${routingKey}`, event, event.eventId);
}

async function deliver(event) {
  if (event.topic === "notification.delivery") {
    const delivered = await notifications.deliver(
      event.payload,
      event.eventId,
      event.payload.correlationId,
    );
    if (!delivered)
      throw new Error("Notification Service did not accept the event");
    return;
  }
  if (event.topic.startsWith("rabbitmq:")) {
    await rabbitmq.publish(
      event.topic.slice("rabbitmq:".length),
      event.payload,
    );
    return;
  }
  if (event.topic === "content.storage.delete") {
    const { storageKey, reason } = event.payload;
    if (reason === "orphan-audit") {
      const owned = await Promise.all(
        ["asset", "uploadSession"].map((model) =>
          repo.findFirst(model, {
            where: { storageKey },
            select: { id: true },
          }),
        ),
      );
      if (owned.some(Boolean)) return;
    }
    const deleted = await storage.deleteObject(storageKey);
    if (!deleted) throw new Error("Object storage did not delete the object");
    return;
  }
  throw new Error(`Unsupported outbox topic: ${event.topic}`);
}

async function publishPending(filter = {}) {
  const candidates = await repo.findMany("outboxEvent", {
    where: {
      ...filter,
      status: { in: ["PENDING", "PROCESSING"] },
      availableAt: { lte: new Date() },
    },
    orderBy: { id: "asc" },
    take: settings.jobs.outboxBatchSize,
  });
  let processed = 0;
  for (const candidate of candidates) {
    const claimed = await repo.updateMany("outboxEvent", {
      where: {
        id: candidate.id,
        attempts: candidate.attempts,
        status: { in: ["PENDING", "PROCESSING"] },
        availableAt: { lte: new Date() },
      },
      data: {
        status: "PROCESSING",
        availableAt: new Date(
          Date.now() + settings.jobs.outboxLeaseSeconds * 1000,
        ),
        attempts: { increment: 1 },
      },
    });
    if (!claimed.count) continue;
    const lease = {
      id: candidate.id,
      status: "PROCESSING",
      attempts: candidate.attempts + 1,
    };
    try {
      await deliver(candidate);
      const settled = await repo.updateMany("outboxEvent", {
        where: lease,
        data: { status: "COMPLETED", completedAt: new Date(), lastError: null },
      });
      if (!settled.count) continue;
      telemetry.increment("content_outbox_completed_total", {
        channel: candidate.topic.startsWith("rabbitmq:")
          ? "event"
          : candidate.topic === "notification.delivery"
            ? "notification"
            : "storage",
      });
    } catch (error) {
      const delaySeconds = Math.min(300, 2 ** Math.min(candidate.attempts, 8));
      const settled = await repo.updateMany("outboxEvent", {
        where: lease,
        data: {
          status: "PENDING",
          availableAt: new Date(Date.now() + delaySeconds * 1000),
          lastError: String(error.message).slice(0, 2000),
        },
      });
      if (!settled.count) continue;
      logger.warn(
        {
          err: error,
          outboxEventId: String(candidate.id),
          topic: candidate.topic,
        },
        "Outbox delivery failed",
      );
      telemetry.increment("content_outbox_retries_total", {
        channel: candidate.topic.startsWith("rabbitmq:")
          ? "event"
          : candidate.topic === "notification.delivery"
            ? "notification"
            : "storage",
      });
    }
    processed += 1;
  }
  return processed;
}

async function updateMetrics() {
  const now = new Date();
  for (const [channel, topic] of [
    ["notification", "notification.delivery"],
    ["event", "rabbitmq:"],
    ["storage", "content.storage.delete"],
  ]) {
    const where = {
      status: { in: ["PENDING", "PROCESSING"] },
      ...(channel === "event" ? { topic: { startsWith: topic } } : { topic }),
    };
    const [size, oldest] = await Promise.all([
      repo.count("outboxEvent", { where }),
      repo.findFirst("outboxEvent", { where, orderBy: { createdAt: "asc" } }),
    ]);
    telemetry.gauge("content_outbox_size", size, { channel });
    telemetry.gauge(
      "content_outbox_oldest_age_seconds",
      oldest ? Math.max(0, (now - oldest.createdAt) / 1000) : 0,
      { channel },
    );
  }
}

module.exports = {
  deliver,
  envelope,
  publishPending,
  record,
  recordDomainEvent,
  updateMetrics,
};
