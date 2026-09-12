const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");

test("Docker client generation has a build-only DATABASE_URL", () => {
  assert.match(
    read("Dockerfile"),
    /RUN DATABASE_URL=postgresql:\/\/build:build@127\.0\.0\.1:5432\/build pnpm prisma:generate/,
  );
});

test("Prisma migration SQL does not manage its own outer transaction", () => {
  for (const migration of [
    "src/api/models/migrations/0001_content_v3/migration.sql",
    "src/api/models/migrations/0002_upload_sessions_idempotency/migration.sql",
  ]) {
    const sql = read(migration);
    assert.doesNotMatch(
      sql,
      /^\s*BEGIN\s*;/im,
      `${migration} must let Prisma manage the transaction`,
    );
    assert.doesNotMatch(
      sql,
      /^\s*COMMIT\s*;/im,
      `${migration} must let Prisma manage the transaction`,
    );
  }
});

test("Compose no longer injects the global shared secret as Identity credential", () => {
  const compose = read("docker-compose.yml");
  assert.doesNotMatch(compose, /MOLITVA_SERVICE_AUTH_SECRET/);
  assert.match(compose, /CONTENT_SERVICE_PRIVATE_KEY/);
  assert.match(compose, /METRICS_BEARER_TOKEN/);
});

test("OpenAPI separates monitoring bearer from internal business service JWT", () => {
  const specification = read("openapi.yaml");
  assert.match(
    specification,
    /x-metrics-operation: &metrics[\s\S]*security: \[\{ metricsAuth: \[\] \}\]/,
  );
  assert.match(
    specification,
    /\/internal\/metrics:\s+get:\s*\{\s*<<:\s*\*metrics/,
  );
});
