const test = require("node:test");
const assert = require("node:assert/strict");
const repo = require("../src/repositories/content-repository");
const { versionedUpdate } = require("../src/services/crud-service");

test("versioned updates lock the row and do not compare truncated timestamps in SQL", async () => {
  const original = {
    transaction: repo.transaction,
    lockById: repo.lockById,
    findUnique: repo.findUnique,
    update: repo.update,
  };
  const timestamp = new Date("2026-09-28T12:34:56.123Z");
  let updateArgs;
  repo.transaction = async (work) => work({ transaction: true });
  repo.lockById = async () => true;
  repo.findUnique = async () => ({
    id: 7n,
    status: "DRAFT",
    updatedAt: timestamp,
  });
  repo.update = async (_model, args) => {
    updateArgs = args;
    return {
      id: 7n,
      status: "DRAFT",
      body: args.data.body,
      updatedAt: new Date(),
    };
  };
  try {
    const result = await versionedUpdate(
      "prayerText",
      7n,
      timestamp.toISOString(),
      { body: "new" },
    );
    assert.equal(result.body, "new");
    assert.deepEqual(updateArgs.where, { id: 7n });
    assert.equal(Object.hasOwn(updateArgs.where, "updatedAt"), false);
    assert.ok(updateArgs.data.updatedAt.getTime() > timestamp.getTime());
  } finally {
    Object.assign(repo, original);
  }
});

test("rich prayer migration keeps existing plain text and adds optional HTML", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const migration = fs.readFileSync(
    path.resolve(
      __dirname,
      "../src/api/models/migrations/0010_prayer_rich_text/migration.sql",
    ),
    "utf8",
  );
  assert.match(migration, /ADD COLUMN body_html TEXT/i);
  assert.doesNotMatch(migration, /DROP|DELETE|TRUNCATE/i);
});
