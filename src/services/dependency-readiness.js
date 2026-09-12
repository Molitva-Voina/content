const repo = require("../repositories/content-repository");
const storage = require("../integrations/object-storage-client");
const scanner = require("../integrations/malware-scanner-client");
const rabbitmq = require("../integrations/rabbitmq-client");
const maintenance = require("../jobs/maintenance");

async function check(operation) {
  const startedAt = Date.now();
  try {
    await operation();
    return { ready: true, durationMs: Date.now() - startedAt };
  } catch {
    return { ready: false, durationMs: Date.now() - startedAt };
  }
}

async function checkDependencies() {
  const [postgres, schema, minio, clamav, rabbitPublisher] = await Promise.all([
    check(() => repo.ping()),
    check(async () => {
      if (!(await repo.checkSchema())) throw new Error("schema is not ready");
    }),
    check(() => storage.headBucket()),
    check(() => scanner.ping()),
    check(async () => {
      if (!(await rabbitmq.probe())) throw new Error("rabbitmq is not ready");
    }),
  ]);
  const notificationWorker = maintenance.getStatus();
  return {
    postgres: { ...postgres, critical: true },
    schema: { ...schema, critical: true },
    minio: { ...minio, critical: false },
    clamav: { ...clamav, critical: false },
    notificationWorker: {
      ready: notificationWorker.ready,
      running: notificationWorker.running,
      critical: false,
    },
    rabbitPublisher: { ...rabbitPublisher, critical: false },
  };
}

function areDependenciesReady(result) {
  return Object.values(result).every(
    (dependency) => !dependency.critical || dependency.ready,
  );
}

module.exports = { areDependenciesReady, checkDependencies };
