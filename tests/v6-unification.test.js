const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");

test("v6 package baseline is exact and exposes the common quality gates", () => {
  const packageJson = JSON.parse(read("package.json"));
  assert.equal(packageJson.version, "2.0.0");
  assert.equal(packageJson.packageManager, "pnpm@10.15.1");
  assert.equal(packageJson.engines.node, "22.14.0");
  assert.equal(packageJson.dependencies["@prisma/client"], "6.19.3");
  assert.equal(packageJson.dependencies.express, "5.2.1");
  assert.equal(packageJson.dependencies.pino, "10.3.1");
  assert.equal(packageJson.dependencies["pino-http"], "11.0.0");
  assert.equal(packageJson.devDependencies.prisma, "6.19.3");
  assert.equal(packageJson.devDependencies.eslint, "9.35.0");
  assert.equal(packageJson.devDependencies.prettier, "3.6.2");
  for (const script of [
    "format",
    "format:check",
    "lint",
    "test",
    "test:integration",
    "verify",
  ]) {
    assert.equal(typeof packageJson.scripts[script], "string");
  }
});

test("v6 Compose pins PostgreSQL and makes MinIO initialization observable and repeatable", () => {
  const compose = read("docker-compose.yml");
  assert.match(compose, /image: postgres:17\.5-alpine/);
  assert.doesNotMatch(compose, /mc admin policy attach[^\n]*\|\| true/);
  assert.match(compose, /mc admin user list local --json/);
  assert.match(compose, /"policyName":"readwrite"/);
  assert.match(compose, /LOG_DISCOVERY_GRACE_SECONDS/);
  for (const event of [
    "minio_init_started",
    "bucket_ready",
    "user_ready",
    "policy_ready",
    "minio_init_completed",
  ]) {
    assert.match(compose, new RegExp(event));
  }
});

test("Event Bus example targets the shared RabbitMQ service and encoded vhost", () => {
  const example = read(".env.example");
  assert.match(
    example,
    /^RABBITMQ_URL=amqp:\/\/content:change-me@rabbitmq:5672\/%2Fmolitva$/m,
  );
});

test("v6 source role names use kebab-case without dot-style suffixes", () => {
  for (const directory of [
    "src/integrations",
    "src/repositories",
    "src/services",
  ]) {
    const names = fs.readdirSync(path.join(root, directory));
    assert.equal(
      names.some((name) => /\.(client|repository|service)\.js$/.test(name)),
      false,
    );
  }
});

test("deprecated aliases warn, resolve, and reject conflicting values", () => {
  const {
    resolveAlias,
    resolveBaseUrl,
    resolveEndpoint,
  } = require("../src/config/env-compat");
  assert.equal(
    resolveAlias("IDENTITY_ACCESS_JWKS_URL", "JWKS_URL", {
      JWKS_URL: "https://identity/jwks",
    }),
    "https://identity/jwks",
  );
  assert.throws(
    () =>
      resolveAlias("IDENTITY_ACCESS_JWKS_URL", "JWKS_URL", {
        IDENTITY_ACCESS_JWKS_URL: "https://identity/new",
        JWKS_URL: "https://identity/old",
      }),
    /Conflicting configuration/,
  );
  assert.equal(
    resolveBaseUrl({
      newName: "IDENTITY_BASE_URL",
      legacyEndpoints: [
        {
          oldName: "IDENTITY_INTROSPECTION_URL",
          path: "/internal/v1/auth/introspect",
        },
      ],
      environment: {
        IDENTITY_INTROSPECTION_URL:
          "https://identity/internal/v1/auth/introspect",
      },
    }),
    "https://identity",
  );
  assert.throws(
    () =>
      resolveEndpoint({
        newBaseName: "NOTIFICATION_BASE_URL",
        path: "/internal/v1/deliveries",
        oldName: "NOTIFICATION_URL",
        environment: {
          NOTIFICATION_BASE_URL: "https://notification-a",
          NOTIFICATION_URL: "https://notification-b/internal/v1/deliveries",
        },
      }),
    /Conflicting configuration/,
  );
});

test("Prisma errors map to the common v6 error codes", () => {
  const { errorHandler } = require("../src/middleware/error-handler");
  const mappings = [
    ["P2002", 409, "RESOURCE_CONFLICT"],
    ["P2003", 409, "STATE_CONFLICT"],
    ["P2025", 404, "RESOURCE_NOT_FOUND"],
    ["P2034", 409, "STATE_CONFLICT"],
    ["P9999", 503, "DATABASE_UNAVAILABLE"],
  ];
  for (const [prismaCode, statusCode, applicationCode] of mappings) {
    let responseStatus;
    let responseBody;
    const response = {
      headersSent: false,
      status(value) {
        responseStatus = value;
        return this;
      },
      json(value) {
        responseBody = value;
      },
    };
    errorHandler(
      { code: prismaCode },
      { id: "request-id" },
      response,
      () => {},
    );
    assert.equal(responseStatus, statusCode);
    assert.equal(responseBody.error.code, applicationCode);
  }
});
