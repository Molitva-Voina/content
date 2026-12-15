const amqp = require("amqplib");
const settings = require("../config/settings");
const { logger } = require("../config/logger");
const telemetry = require("../services/telemetry-service");
const { rabbitMqConnection } = require("./rabbitmq-connection");

let connection;
let channel;
let connecting;

function reset() {
  connection = undefined;
  channel = undefined;
  connecting = undefined;
}

async function connect() {
  if (!settings.rabbitmq.url) return null;
  if (channel) return channel;
  if (connecting) return connecting;
  connecting = (async () => {
    const target = rabbitMqConnection(settings.rabbitmq, "content-publisher");
    const nextConnection = await amqp.connect(target.url, {
      ...target.options,
      timeout: settings.rabbitmq.connectTimeoutMs,
    });
    nextConnection.on("error", (error) =>
      logger.warn(
        { err: error, event: "rabbitmq_connection_error" },
        "RabbitMQ connection error",
      ),
    );
    nextConnection.on("close", reset);
    const nextChannel = await nextConnection.createConfirmChannel();
    connection = nextConnection;
    channel = nextChannel;
    connecting = undefined;
    return channel;
  })().catch(async (error) => {
    await close();
    throw error;
  });
  return connecting;
}

function validateEnvelope(envelope, routingKey) {
  if (
    !envelope ||
    envelope.eventId == null ||
    envelope.eventType == null ||
    envelope.eventVersion !== 1 ||
    envelope.producer !== "content" ||
    `${envelope.eventType}.v${envelope.eventVersion}` !== routingKey
  ) {
    throw new Error("Invalid Content event envelope");
  }
}

async function publish(routingKey, envelope) {
  validateEnvelope(envelope, routingKey);
  const body = Buffer.from(JSON.stringify(envelope));
  if (body.length > settings.rabbitmq.maxMessageBytes)
    throw new Error("RabbitMQ message exceeds configured limit");
  const startedAt = Date.now();
  try {
    const activeChannel = await connect();
    if (!activeChannel) throw new Error("RABBITMQ_URL is not configured");
    activeChannel.publish(settings.rabbitmq.exchange, routingKey, body, {
      persistent: true,
      contentType: "application/json",
      contentEncoding: "utf-8",
      messageId: envelope.eventId,
      correlationId: envelope.correlationId,
      timestamp: Math.floor(Date.parse(envelope.occurredAt) / 1000),
      type: envelope.eventType,
      appId: "content",
    });
    await activeChannel.waitForConfirms();
    telemetry.observe("rabbitmq_publish", Date.now() - startedAt, true);
    telemetry.increment("content_event_publisher_confirms_total", {
      result: "confirmed",
    });
    return true;
  } catch (error) {
    telemetry.observe("rabbitmq_publish", Date.now() - startedAt, false);
    telemetry.increment("content_event_publisher_confirms_total", {
      result: "failed",
    });
    await close();
    throw error;
  }
}

async function probe() {
  if (!settings.rabbitmq.url) return false;
  await connect();
  return Boolean(channel);
}

async function close() {
  const activeChannel = channel;
  const activeConnection = connection;
  reset();
  if (activeChannel) await activeChannel.close().catch(() => {});
  if (activeConnection) await activeConnection.close().catch(() => {});
}

module.exports = { close, probe, publish, validateEnvelope };
