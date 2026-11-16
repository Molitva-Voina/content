const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("Content Prisma schema has no Identity models, relations or SQL foreign keys", () => {
  const root = path.resolve(__dirname, "../src/api/models");
  const files = fs
    .readdirSync(root, { recursive: true })
    .filter((name) => /\.(prisma|sql)$/.test(name));
  const text = files
    .map((name) => fs.readFileSync(path.join(root, name), "utf8"))
    .join("\n")
    .toLowerCase();
  assert.equal(/identity\.(users?|accounts?)/.test(text), false);
  assert.equal(/model\s+identityuser/.test(text), false);
  for (const field of [
    "user_id",
    "created_by_user_id",
    "updated_by_user_id",
    "published_by_user_id",
    "archived_by_user_id",
    "actor_user_id",
    "assigned_to_user_id",
    "processed_by_user_id",
    "uploaded_by_user_id",
    "deleted_by_user_id",
  ]) {
    assert.equal(
      new RegExp(`foreign key \\(${field}\\)`).test(text),
      false,
      `${field} must remain a logical scalar ID`,
    );
  }
});

test("append-only logs are protected by database triggers", () => {
  const migration = fs.readFileSync(
    path.resolve(
      __dirname,
      "../src/api/models/migrations/0001_content_v3/migration.sql",
    ),
    "utf8",
  );
  assert.match(migration, /trg_content_workflow_events_immutable/);
  assert.match(migration, /trg_content_contact_request_events_immutable/);
});

test("readiness checks Prisma migrations in the Content schema", () => {
  const repository = fs.readFileSync(
    path.resolve(__dirname, "../src/repositories/content-repository.js"),
    "utf8",
  );
  assert.match(repository, /FROM content\._prisma_migrations/);
  assert.doesNotMatch(repository, /FROM public\._prisma_migrations/);
});

test("PHP parity migration safely restores anonymous landing contact requests", () => {
  const restrictiveMigration = fs.readFileSync(
    path.resolve(
      __dirname,
      "../src/api/models/migrations/0003_contact_request_user_required/migration.sql",
    ),
    "utf8",
  );
  const parityMigration = fs.readFileSync(
    path.resolve(
      __dirname,
      "../src/api/models/migrations/0012_php_backend_parity/migration.sql",
    ),
    "utf8",
  );
  assert.match(
    restrictiveMigration,
    /CHECK \(user_id IS NOT NULL\) NOT VALID/i,
  );
  assert.match(
    parityMigration,
    /DROP CONSTRAINT IF EXISTS contact_requests_user_id_required/i,
  );
  assert.doesNotMatch(
    parityMigration,
    /DELETE\s+FROM\s+content\.contact_requests/i,
  );
  assert.doesNotMatch(parityMigration, /identity\.(users?|accounts?)/i);
  assert.match(parityMigration, /CREATE TABLE content\.occupations/i);
  assert.match(parityMigration, /ALTER COLUMN occupation SET NOT NULL/i);
  assert.match(parityMigration, /тестовая категория/i);
  assert.doesNotMatch(
    parityMigration,
    /CREATE UNIQUE INDEX uq_content_seo_domains_domain_name_normalized/i,
  );
});
