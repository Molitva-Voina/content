const repo = require("../repositories/content-repository");
const outbox = require("../services/outbox-service");
const settings = require("../config/settings");
const { logger } = require("../config/logger");
const storage = require("../integrations/object-storage-client");
const telemetry = require("../services/telemetry-service");

const status = {
  running: false,
  lastStartedAt: null,
  lastSucceededAt: null,
  lastErrorAt: null,
  lastOrphanAuditAt: null,
};

async function cleanupExpiredUploads() {
  const cutoff = new Date(
    Date.now() - settings.storage.uploadCleanupGraceSeconds * 1000,
  );
  const sessions = await repo.findMany("uploadSession", {
    where: { completedAssetId: null, expiresAt: { lt: cutoff } },
    orderBy: { expiresAt: "asc" },
    take: 100,
  });
  for (const session of sessions) {
    await repo.transaction(async (tx) => {
      const removed = await repo.deleteMany(
        "uploadSession",
        {
          where: {
            id: session.id,
            completedAssetId: null,
            expiresAt: { lt: cutoff },
          },
        },
        tx,
      );
      if (removed.count)
        await outbox.record(tx, "content.storage.delete", {
          storageKey: session.storageKey,
        });
    });
  }
  telemetry.increment("content_storage_cleanup_total", {}, sessions.length);
  telemetry.gauge("content_storage_expired_upload_backlog", sessions.length);
  return sessions.length;
}

async function auditOrphans() {
  if (
    status.lastOrphanAuditAt &&
    Date.now() - status.lastOrphanAuditAt.getTime() <
      settings.storage.orphanAuditIntervalMs
  )
    return 0;
  const objects = await storage.listObjects("content/library/");
  const cutoff = Date.now() - settings.storage.orphanGraceSeconds * 1000;
  const candidates = objects.filter(
    (item) => item.key && item.lastModified.getTime() < cutoff,
  );
  const assets = candidates.length
    ? await repo.findMany("asset", {
        where: { storageKey: { in: candidates.map((item) => item.key) } },
        select: { storageKey: true },
      })
    : [];
  const owned = new Set(assets.map((asset) => asset.storageKey));
  const orphans = candidates.filter((item) => !owned.has(item.key));
  for (const orphan of orphans)
    await repo.transaction((tx) =>
      outbox.record(tx, "content.storage.delete", {
        storageKey: orphan.key,
        reason: "orphan-audit",
      }),
    );
  status.lastOrphanAuditAt = new Date();
  telemetry.gauge("content_storage_orphans_found", orphans.length);
  return orphans.length;
}

async function runOnce() {
  status.running = true;
  status.lastStartedAt = new Date();
  try {
    await cleanupExpiredUploads();
    await auditOrphans();
    await outbox.publishPending();
    await outbox.updateMetrics();
    await repo.deleteMany("idempotencyRecord", {
      where: { expiresAt: { lt: new Date() } },
    });
    await repo.deleteMany("rateLimitBucket", {
      where: { expiresAt: { lt: new Date() } },
    });
    status.lastSucceededAt = new Date();
    status.lastErrorAt = null;
  } catch (error) {
    status.lastErrorAt = new Date();
    throw error;
  } finally {
    status.running = false;
  }
}

function start() {
  const execute = () =>
    runOnce().catch((error) =>
      logger.error({ err: error }, "Content maintenance failed"),
    );
  execute();
  const timer = setInterval(execute, settings.storage.cleanupIntervalMs);
  timer.unref();
  return timer;
}

function getStatus() {
  const maxAge = settings.storage.cleanupIntervalMs * 3;
  return {
    ...status,
    ready:
      !settings.jobs.enabled ||
      Boolean(
        status.lastSucceededAt &&
          Date.now() - status.lastSucceededAt.getTime() <= maxAge,
      ),
  };
}

module.exports = {
  auditOrphans,
  cleanupExpiredUploads,
  getStatus,
  runOnce,
  start,
};
