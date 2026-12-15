const test = require("node:test");
const assert = require("node:assert/strict");
const storage = require("../src/integrations/object-storage-client");
const jobs = require("../src/jobs/maintenance");
const repo = require("../src/repositories/content-repository");
const outbox = require("../src/services/outbox-service");
const { logger } = require("../src/config/logger");

test("storage failures are isolated from repeated publication and overlapping tasks", async (t) => {
  const gate = Promise.withResolvers();
  let publishes = 0;
  t.mock.method(logger, "error", () => {});
  t.mock.method(repo, "findMany", async () => []);
  t.mock.method(repo, "deleteMany", async () => ({ count: 0 }));
  t.mock.method(outbox, "updateMetrics", async () => {});
  t.mock.method(outbox, "publishPending", async (filter) => {
    if (filter.topic.not) {
      publishes++;
      await gate.promise;
    }
  });
  const audit = t.mock.method(storage, "listObjectPages", () => {
    throw Error("list failed");
  });
  const a = jobs.runOnce(),
    b = jobs.runOnce();
  gate.resolve();
  await Promise.all([a, b]);
  await jobs.runOnce();
  await jobs.runOnce();
  assert.equal(publishes, 3);
  assert.equal(audit.mock.callCount(), 3);
  assert.ok(jobs.getStatus().jobs.audit.lastErrorAt);
  assert.equal(jobs.getStatus().jobs.publish.lastErrorAt, null);
});
test("audit reaches key 5001 and rechecks ownership at delivery", async (t) => {
  const keys = Array.from({ length: 5001 }, (_, i) => ({
    key: "content/library/" + i,
    lastModified: new Date(1),
  }));
  t.mock.method(storage, "listObjectPages", async function* () {
    for (let i = 0; i < keys.length; i += 1000) yield keys.slice(i, i + 1000);
  });
  t.mock.method(repo, "findMany", async (model, { where }) =>
    model === "asset"
      ? where.storageKey.in
          .filter((x) => x !== keys.at(-1).key)
          .map((storageKey) => ({ storageKey }))
      : [],
  );
  const events = [];
  t.mock.method(repo, "transaction", async (work) => work({}));
  t.mock.method(outbox, "record", async (_, topic, payload) =>
    events.push({ topic, payload }),
  );
  for (let i = 0; i < 6; i++) assert.equal(await jobs.auditOrphans(0), null);
  assert.equal(await jobs.auditOrphans(0), 1);
  assert.equal(events[0].payload.storageKey, keys.at(-1).key);
  const remove = t.mock.method(storage, "deleteObject", async () => true);
  t.mock.method(repo, "findFirst", async (model) =>
    model === "asset" ? { id: 1n } : null,
  );
  await outbox.deliver(events[0]);
  assert.equal(remove.mock.callCount(), 0);
});
