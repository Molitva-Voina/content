const settings = require("../config/settings");
const { getServiceToken } = require("./identity-service-token");
const { logger } = require("../config/logger");
const telemetry = require("../services/telemetry-service");

function accepted(response) {
  return response.status === 202 || response.status === 200;
}

async function deliver(delivery, outboxId, correlationId) {
  if (!settings.integrations.notificationsUrl) return false;
  const startedAt = Date.now();
  try {
    const token = getServiceToken(
      settings.integrations.notificationAudience,
      ["notifications:deliver"],
      settings.integrations.notificationServiceToken ?? "",
    );
    const response = await fetch(settings.integrations.notificationsUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        "idempotency-key": String(outboxId),
        "x-correlation-id":
          correlationId ?? delivery.correlationId ?? String(outboxId),
      },
      body: JSON.stringify({ ...delivery, requestedBy: "content" }),
      signal: AbortSignal.timeout(5000),
    });
    telemetry.observe(
      "notification_delivery",
      Date.now() - startedAt,
      accepted(response),
    );
    if (accepted(response)) return true;
    logger.warn(
      {
        event: "notification_delivery_rejected",
        statusCode: response.status,
        outboxId: String(outboxId),
      },
      "Notifications не принял delivery",
    );
    return false;
  } catch (error) {
    telemetry.observe("notification_delivery", Date.now() - startedAt, false);
    logger.warn(
      {
        err: error,
        event: "notification_delivery_failed",
        outboxId: String(outboxId),
      },
      "Notifications недоступен",
    );
    return false;
  }
}

module.exports = { accepted, deliver };
