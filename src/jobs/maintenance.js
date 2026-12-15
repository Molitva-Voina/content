const { clearTimeout } = require("node:timers");
const repo = require("../repositories/content-repository");
const outbox = require("../services/outbox-service");
const settings = require("../config/settings");
const { logger } = require("../config/logger");
const storage = require("../integrations/object-storage-client");
const telemetry = require("../services/telemetry-service");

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

async function* auditPages() {
  const cutoff = Date.now() - settings.storage.orphanGraceSeconds * 1000;
  let count = 0;
  for await (const page of storage.listObjectPages("content/library/")) {
    const keys = page
      .filter((item) => item.key && item.lastModified.getTime() < cutoff)
      .map((item) => item.key);
    telemetry.increment("content_storage_audit_keys_total", {}, page.length);
    if (!keys.length) {
      yield;
      continue;
    }
    const links = await Promise.all(
      ["asset", "uploadSession"].map((model) =>
        repo.findMany(model, {
          where: { storageKey: { in: keys } },
          select: { storageKey: true },
        }),
      ),
    );
    const owned = new Set(links.flat().map((row) => row.storageKey));
    for (const storageKey of keys) {
      if (owned.has(storageKey)) continue;
      await repo.transaction((tx) =>
        outbox.record(tx, "content.storage.delete", {
          storageKey,
          reason: "orphan-audit",
        }),
      );
      count++;
    }
    yield;
  }
  telemetry.increment("content_storage_audit_passes_total");
  telemetry.gauge("content_storage_orphans_found", count);
  return count;
}

// Retain the continuation cursor between slices. A restart safely starts a new pass.
let scan;
async function auditOrphans(budgetMs = 30000) {
  scan ??= auditPages();
  const deadline = Date.now() + budgetMs;
  try {
    do {
      const page = await scan.next();
      if (page.done) {
        scan = null;
        return page.value;
      }
    } while (Date.now() < deadline);
    return null;
  } catch (error) {
    scan = null;
    throw error;
  }
}

const interval = settings.storage.cleanupIntervalMs;
const tasks = {
  publish: [
    interval,
    () => outbox.publishPending({ topic: { not: "content.storage.delete" } }),
  ],
  deleteObjects: [
    interval,
    () => outbox.publishPending({ topic: "content.storage.delete" }),
  ],
  metrics: [interval, () => outbox.updateMetrics()],
  cleanup: [
    interval,
    async () => {
      await cleanupExpiredUploads();
      for (const model of ["idempotencyRecord", "rateLimitBucket"])
        await repo.deleteMany(model, {
          where: { expiresAt: { lt: new Date() } },
        });
    },
  ],
  audit: [settings.storage.orphanAuditIntervalMs, auditOrphans],
};
const running = new Map();
const states = {};
function runTask(job) {
  if (running.has(job)) return running.get(job);
  const state = (states[job] ??= {});
  state.lastStartedAt = new Date();
  const active = Promise.resolve()
    .then(tasks[job][1])
    .then(
      (result) => {
        if (job === "audit" && result === null) return;
        state.lastSucceededAt = new Date();
        state.lastErrorAt = null;
        telemetry.gauge(
          "content_job_last_success_timestamp_seconds",
          Date.now() / 1000,
          { job },
        );
      },
      (err) => {
        state.lastErrorAt = new Date();
        telemetry.increment("content_job_failures_total", { job });
        logger.error({ err, job }, "Content maintenance failed");
      },
    )
    .finally(() => running.delete(job));
  running.set(job, active);
  return active;
}
function runOnce() {
  return Promise.all(Object.keys(tasks).map(runTask));
}
function start() {
  let stopped = false;
  let nextAudit;
  const timers = Object.entries(tasks)
    .filter(([job]) => job !== "audit")
    .map(([job, [ms]]) => {
      runTask(job);
      return setInterval(() => runTask(job), ms).unref();
    });
  const audit = async () => {
    await runTask("audit");
    if (!stopped)
      nextAudit = setTimeout(audit, scan ? 1000 : tasks.audit[0]).unref();
  };
  audit();
  return {
    stop: () => {
      stopped = true;
      clearTimeout(nextAudit);
      timers.forEach(clearInterval);
    },
    drain: () => Promise.all(running.values()),
  };
}
function getStatus() {
  const last = states.publish?.lastSucceededAt;
  return {
    ...states.publish,
    jobs: states,
    running: running.has("publish"),
    ready:
      !settings.jobs.enabled ||
      Boolean(last && Date.now() - last.getTime() <= interval * 3),
  };
}
module.exports = {
  auditOrphans,
  cleanupExpiredUploads,
  getStatus,
  runOnce,
  start,
};
