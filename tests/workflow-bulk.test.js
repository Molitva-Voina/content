const test = require("node:test");
const assert = require("node:assert/strict");
const repo = require("../src/repositories/content-repository");
const outbox = require("../src/services/outbox-service");
const { transitionEntities } = require("../src/services/workflow-service");

test("bulk workflow changes selected prayers in one transaction", async (t) => {
  t.mock.method(repo, "lockById", async () => true);
  const original = {
    transaction: repo.transaction,
    findUnique: repo.findUnique,
    update: repo.update,
    create: repo.create,
    recordDomainEvent: outbox.recordDomainEvent,
  };
  const tx = { name: "bulk-transaction" };
  const updatedIds = [];
  let transactionCalls = 0;
  try {
    repo.transaction = async (work) => {
      transactionCalls += 1;
      return work(tx);
    };
    repo.findUnique = async (model, args, client) => {
      assert.equal(client, tx);
      assert.equal(model, "prayerText");
      return {
        id: args.where.id,
        categoryId: 9n,
        updatedAt: new Date(),
        status: "DRAFT",
      };
    };
    repo.update = async (model, args, client) => {
      assert.equal(client, tx);
      assert.equal(model, "prayerText");
      updatedIds.push(args.where.id);
      return { id: args.where.id, ...args.data };
    };
    repo.create = async (model, args, client) => {
      assert.equal(client, tx);
      assert.equal(model, "workflowEvent");
      return args.data;
    };
    outbox.recordDomainEvent = async (client) => {
      assert.equal(client, tx);
    };

    const result = await transitionEntities(
      "PRAYER_TEXT",
      [1n, 2n, 2n],
      "submit",
      null,
      { userId: 7n, permissions: new Set(["content.review"]) },
    );

    assert.equal(transactionCalls, 1);
    assert.deepEqual(updatedIds, [1n, 2n]);
    assert.equal(result.length, 2);
    assert.ok(result.every((item) => item.status === "IN_REVIEW"));
  } finally {
    repo.transaction = original.transaction;
    repo.findUnique = original.findUnique;
    repo.update = original.update;
    repo.create = original.create;
    outbox.recordDomainEvent = original.recordDomainEvent;
  }
});

test("bulk workflow archives and restores selected prayers", async (t) => {
  t.mock.method(repo, "lockById", async () => true);
  const original = {
    transaction: repo.transaction,
    findUnique: repo.findUnique,
    update: repo.update,
    create: repo.create,
    recordDomainEvent: outbox.recordDomainEvent,
  };
  const tx = { name: "bulk-archive-transaction" };
  const statuses = new Map([
    ["1", "PUBLISHED"],
    ["2", "PUBLISHED"],
  ]);
  try {
    repo.transaction = async (work) => work(tx);
    repo.findUnique = async (model, args, client) => {
      assert.equal(client, tx);
      assert.equal(model, "prayerText");
      return {
        id: args.where.id,
        categoryId: 9n,
        updatedAt: new Date(),
        status: statuses.get(String(args.where.id)),
      };
    };
    repo.update = async (model, args, client) => {
      assert.equal(client, tx);
      assert.equal(model, "prayerText");
      statuses.set(String(args.where.id), args.data.status);
      return { id: args.where.id, ...args.data };
    };
    repo.create = async (_model, args, client) => {
      assert.equal(client, tx);
      return args.data;
    };
    outbox.recordDomainEvent = async (client) => {
      assert.equal(client, tx);
    };

    const actor = {
      userId: 7n,
      permissions: new Set(["content.publish"]),
    };
    const archived = await transitionEntities(
      "PRAYER_TEXT",
      [1n, 2n],
      "archive",
      null,
      actor,
    );
    assert.ok(archived.every((item) => item.status === "ARCHIVED"));

    const restored = await transitionEntities(
      "PRAYER_TEXT",
      [1n, 2n],
      "restore",
      null,
      actor,
    );
    assert.ok(restored.every((item) => item.status === "DRAFT"));
  } finally {
    repo.transaction = original.transaction;
    repo.findUnique = original.findUnique;
    repo.update = original.update;
    repo.create = original.create;
    outbox.recordDomainEvent = original.recordDomainEvent;
  }
});

test("bulk workflow rejects an empty selection", async () => {
  await assert.rejects(
    () =>
      transitionEntities("PRAYER_TEXT", [], "submit", null, {
        userId: 7n,
        permissions: new Set(["content.review"]),
      }),
    (error) =>
      error.statusCode === 400 && error.code === "WORKFLOW_ENTITY_IDS_INVALID",
  );
});
