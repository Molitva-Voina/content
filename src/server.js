const { validateConfiguration } = require("./config/validate");

validateConfiguration();

const app = require("./app");
const settings = require("./config/settings");
const { logger } = require("./config/logger");
const { prisma } = require("./config/prisma");
const {
  areDependenciesReady,
  checkDependencies,
} = require("./services/dependency-readiness");
const maintenance = require("./jobs/maintenance");
const rabbitmq = require("./integrations/rabbitmq-client");

let server;
let jobsTimer;

function readinessLogFields(result) {
  return {
    postgresReady: result.postgres.ready,
    postgresDurationMs: result.postgres.durationMs,
    schemaReady: result.schema.ready,
    schemaDurationMs: result.schema.durationMs,
    minioReady: result.minio.ready,
    minioDurationMs: result.minio.durationMs,
    clamavReady: result.clamav.ready,
    clamavDurationMs: result.clamav.durationMs,
    notificationWorkerReady: result.notificationWorker.ready,
    rabbitPublisherReady: result.rabbitPublisher.ready,
    rabbitPublisherDurationMs: result.rabbitPublisher.durationMs,
  };
}

async function start() {
  logger.info({ event: "startup_started" }, "Запуск Content");
  const dependencies = await checkDependencies();
  const fields = readinessLogFields(dependencies);
  if (!areDependenciesReady(dependencies)) {
    logger.error(
      { event: "startup_failed", ...fields },
      "Проверка зависимостей Content не пройдена",
    );
    await prisma.$disconnect();
    process.exitCode = 1;
    return null;
  }
  logger.info(
    { event: "dependencies_ready", ...fields },
    "Зависимости Content готовы",
  );
  server = app.listen(settings.api.port, () => {
    logger.info(
      { event: "startup_completed", port: settings.api.port },
      "Content принимает запросы",
    );
  });
  if (settings.jobs.enabled) jobsTimer = maintenance.start();
  return server;
}

function shutdown(signal) {
  logger.info({ event: "shutdown_started", signal }, "Остановка Content");
  if (jobsTimer) jobsTimer.stop();
  if (!server) {
    process.exit(0);
    return;
  }
  server.close(async () => {
    await jobsTimer?.drain();
    await rabbitmq.close();
    await prisma.$disconnect();
    logger.info({ event: "shutdown_completed", signal }, "Content остановлен");
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

start().catch(async (error) => {
  logger.error({ err: error, event: "startup_failed" }, "Content не запущен");
  await prisma.$disconnect();
  process.exitCode = 1;
});

module.exports = { shutdown, start };
