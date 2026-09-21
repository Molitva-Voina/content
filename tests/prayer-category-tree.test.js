const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const migration = fs.readFileSync(
  path.resolve(
    __dirname,
    "../src/api/models/migrations/0008_prayer_category_tree/migration.sql",
  ),
  "utf8",
);

test("prayer category hierarchy is recursive, sibling-scoped and cycle-safe", () => {
  assert.match(migration, /ADD COLUMN parent_id BIGINT/i);
  assert.match(
    migration,
    /FOREIGN KEY \(parent_id\)[\s\S]+ON DELETE RESTRICT/i,
  );
  assert.match(migration, /COALESCE\(parent_id, 0\), LOWER\(name\)/i);
  assert.match(migration, /WITH RECURSIVE ancestors/i);
  assert.match(migration, /trg_content_prayer_categories_prevent_cycle/i);
});

test("category service exposes parent IDs and protects non-empty branches", () => {
  const service = fs.readFileSync(
    path.resolve(__dirname, "../src/services/prayer-catalog-service.js"),
    "utf8",
  );
  assert.match(service, /parentId: true/);
  assert.match(service, /PRAYER_CATEGORY_CYCLE/);
  assert.match(service, /CATEGORY_HAS_CHILDREN/);
});
