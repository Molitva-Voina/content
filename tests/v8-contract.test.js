const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

process.env.NODE_ENV = "test";
process.env.CONTENT_SERVICE_SUBJECT = "content";
process.env.SERVICE_JWT_ISSUER = "molitva-services";
process.env.CONTENT_SERVICE_KEY_ID = "content-key";
process.env.SERVICE_JWT_TTL_SECONDS = "120";
process.env.NOTIFICATIONS_SERVICE_AUDIENCE = "notifications-internal";
process.env.CONTENT_S3_INTERNAL_ENDPOINT = "http://content-minio:9000";
process.env.CONTENT_S3_PUBLIC_ENDPOINT = "https://cdn.example.org/storage";
process.env.CONTENT_S3_ACCESS_KEY = "content-test";
process.env.CONTENT_S3_SECRET_KEY = "content-test-secret";

const { privateKey } = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
process.env.CONTENT_SERVICE_PRIVATE_KEY = privateKey
  .export({ format: "pem", type: "pkcs8" })
  .toString();

const {
  getServiceToken,
  serviceJwks,
} = require("../src/integrations/identity-service-token");
const { accepted } = require("../src/integrations/notification-client");
const {
  envelope,
  recordDomainEvent,
} = require("../src/services/outbox-service");
const { validateEnvelope } = require("../src/integrations/rabbitmq-client");
const {
  createUploadRequest,
  createDownloadUrl,
  createInlineUrl,
} = require("../src/integrations/object-storage-client");
const { render } = require("../src/services/email-template-service");

test("Notifications token has the required audience, subject and scope", () => {
  const token = getServiceToken("notifications-internal", [
    "notifications:deliver",
  ]);
  const claims = JSON.parse(
    Buffer.from(token.split(".")[1], "base64url").toString("utf8"),
  );
  assert.equal(claims.aud, "notifications-internal");
  assert.equal(claims.sub, "content");
  assert.equal(claims.scope, "notifications:deliver");
  assert.ok(claims.exp - claims.iat <= 120);
  assert.equal(serviceJwks().keys[0].kid, "content-key");
});

test("Notifications outbox completes only on accepted or idempotent response", () => {
  assert.equal(accepted({ status: 202 }), true);
  assert.equal(accepted({ status: 200 }), true);
  assert.equal(accepted({ status: 201 }), false);
  assert.equal(accepted({ status: 409 }), false);
  assert.equal(accepted({ status: 500 }), false);
});

test("RabbitMQ envelope and event catalog reject unsafe event shapes", () => {
  const event = envelope(
    "content.item.published",
    { itemId: "42", itemType: "library_book", status: "PUBLISHED" },
    { eventId: crypto.randomUUID(), correlationId: "trace-1" },
  );
  assert.doesNotThrow(() =>
    validateEnvelope(event, "content.item.published.v1"),
  );
  assert.throws(() => validateEnvelope(event, "content.item.updated.v1"));
  assert.throws(() =>
    recordDomainEvent({}, "content.item.published.v1", {
      itemId: "42",
      itemType: "library_book",
      status: "PUBLISHED",
      email: "private@example.org",
    }),
  );
});

test("presigned upload keeps the public host/path and signs MIME plus checksum", () => {
  const upload = createUploadRequest(
    "content/tmp/library/cover/2026/09/file.png",
    "image/png",
    "a".repeat(64),
  );
  const url = new URL(upload.url);
  assert.equal(url.origin, "https://cdn.example.org");
  assert.equal(
    url.pathname,
    "/storage/content/content/tmp/library/cover/2026/09/file.png",
  );
  assert.match(
    url.searchParams.get("X-Amz-SignedHeaders"),
    /content-type;host;x-amz-meta-sha256/,
  );
  assert.deepEqual(upload.requiredHeaders, {
    "content-type": "image/png",
    "x-amz-meta-sha256": "a".repeat(64),
  });
});

test("library PDF links explicitly select browser reading or download", () => {
  const inlineValue = createInlineUrl(
    "content/library/document/book.pdf",
    "Полный молитвослов.pdf",
  );
  const downloadValue = createDownloadUrl(
    "content/library/document/book.pdf",
    "Полный молитвослов.pdf",
  );
  const inline = new URL(inlineValue);
  const download = new URL(downloadValue);
  assert.doesNotMatch(inlineValue, /\+/);
  assert.match(inlineValue, /%20/);
  assert.ok(
    inlineValue.indexOf("X-Amz-Algorithm") <
      inlineValue.indexOf("response-content-disposition"),
  );
  assert.match(
    inline.searchParams.get("response-content-disposition"),
    /^inline;/,
  );
  assert.match(
    download.searchParams.get("response-content-disposition"),
    /^attachment;/,
  );
  assert.equal(
    inline.searchParams.get("response-content-type"),
    "application/pdf",
  );
  assert.match(
    inline.searchParams.get("response-content-disposition"),
    /%D0%9F/,
  );
});

test("template variable schema rejects unsafe URL schemes and wrong types", () => {
  const template = {
    subject: "Link {{resetUrl}}",
    bodyHtml: '<a href="{{resetUrl}}">open</a>',
    bodyText: "{{resetUrl}}",
    allowedVariables: ["resetUrl"],
    variableSchema: {
      resetUrl: { type: "string", format: "url", maxLength: 500 },
    },
  };
  assert.throws(
    () => render(template, { resetUrl: "javascript:alert(1)" }),
    (error) => error.code === "TEMPLATE_VARIABLE_URL_INVALID",
  );
  assert.throws(
    () => render(template, { resetUrl: 42 }),
    (error) => error.code === "TEMPLATE_VARIABLE_TYPE_INVALID",
  );
});
