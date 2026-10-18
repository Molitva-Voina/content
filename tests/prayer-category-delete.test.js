const test = require("node:test");
const assert = require("node:assert/strict");
const repo = require("../src/repositories/content-repository");
const outbox = require("../src/services/outbox-service");
const {
  deletePrayerCategory,
} = require("../src/services/prayer-catalog-service");

const actor = {
  userId: 7n,
  permissions: new Set(["content.catalog.manage", "content.publish"]),
};

const withMocks = async (current, work) => {
  const original = {
    findUnique: repo.findUnique,
    transaction: repo.transaction,
    create: repo.create,
    delete: repo.delete,
    recordDomainEvent: outbox.recordDomainEvent,
  };
  const tx = { name: "category-delete-transaction" };
  const deleted = [];
  try {
    repo.findUnique = async () => current;
    repo.transaction = async (callback) => callback(tx);
    repo.create = async (_model, args, client) => {
      assert.equal(client, tx);
      return args.data;
    };
    repo.delete = async (model, args, client) => {
      assert.equal(client, tx);
      deleted.push({ model, id: args.where.id });
      return current;
    };
    outbox.recordDomainEvent = async (client) => {
      assert.equal(client, tx);
    };
    await work(deleted);
  } finally {
    repo.findUnique = original.findUnique;
    repo.transaction = original.transaction;
    repo.create = original.create;
    repo.delete = original.delete;
    outbox.recordDomainEvent = original.recordDomainEvent;
  }
};

test("archived empty prayer category can be deleted", async () => {
  await withMocks(
    {
      id: 42n,
      status: "ARCHIVED",
      _count: { prayerTexts: 0, children: 0 },
    },
    async (deleted) => {
      await deletePrayerCategory(42n, actor);
      assert.deepEqual(deleted, [{ model: "prayerCategory", id: 42n }]);
    },
  );
});

test("non-empty archived prayer category remains protected", async () => {
  await withMocks(
    {
      id: 42n,
      status: "ARCHIVED",
      _count: { prayerTexts: 1, children: 0 },
    },
    async (deleted) => {
      await assert.rejects(
        () => deletePrayerCategory(42n, actor),
        (error) =>
          error.statusCode === 409 && error.code === "CATEGORY_NOT_EMPTY",
      );
      assert.equal(deleted.length, 0);
    },
  );
});

test("published prayer category must be archived before deletion", async () => {
  await withMocks(
    {
      id: 42n,
      status: "PUBLISHED",
      _count: { prayerTexts: 0, children: 0 },
    },
    async (deleted) => {
      await assert.rejects(
        () => deletePrayerCategory(42n, actor),
        (error) =>
          error.statusCode === 409 && error.code === "DELETE_STATE_INVALID",
      );
      assert.equal(deleted.length, 0);
    },
  );
});
