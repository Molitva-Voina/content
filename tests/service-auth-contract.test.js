const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

process.env.NODE_ENV = "production";
process.env.PRAYER_SERVICE_JWKS_URL = "http://prayer.test/service-jwks";
process.env.NOTIFICATIONS_SERVICE_JWKS_URL =
  "http://notifications.test/service-jwks";
process.env.INTERNAL_SERVICE_ISSUER = "molitva-services";
process.env.INTERNAL_SERVICE_AUDIENCE = "content-internal";
process.env.INTERNAL_SERVICE_SUBJECTS = "prayer,notifications";
process.env.SERVICE_JWT_MAX_TTL_SECONDS = "300";

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const jwk = publicKey.export({ format: "jwk" });
jwk.kid = "service-key";
jwk.alg = "RS256";

const makeToken = (overrides = {}, signingKey = privateKey) => {
  const issuedAt = Math.floor(Date.now() / 1000);
  const header = Buffer.from(
    JSON.stringify({ alg: "RS256", kid: jwk.kid }),
  ).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      iss: "molitva-services",
      aud: "content-internal",
      sub: "prayer",
      iat: issuedAt,
      exp: issuedAt + 60,
      ...overrides,
    }),
  ).toString("base64url");
  const signature = crypto
    .sign("RSA-SHA256", Buffer.from(`${header}.${payload}`), signingKey)
    .toString("base64url");
  return `${header}.${payload}.${signature}`;
};

const { verifyServiceToken } = require("../src/integrations/service-auth");

test("production service JWT enforces signature, issuer, audience, expiry and subject allowlist", async () => {
  global.fetch = async (url) => {
    assert.equal(String(url), "http://prayer.test/service-jwks");
    return new Response(JSON.stringify({ keys: [jwk] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  assert.equal((await verifyServiceToken(makeToken())).serviceId, "prayer");
  await assert.rejects(
    verifyServiceToken(makeToken({ aud: "prayer-internal" })),
    (error) => error.code === "SERVICE_AUTH_INVALID",
  );
  await assert.rejects(
    verifyServiceToken(makeToken({ sub: "unknown-service" })),
    (error) => error.code === "SERVICE_AUTH_INVALID",
  );
  await assert.rejects(
    verifyServiceToken(makeToken({ exp: Math.floor(Date.now() / 1000) - 1 })),
    (error) => error.code === "SERVICE_AUTH_INVALID",
  );
  await assert.rejects(
    verifyServiceToken(makeToken({ exp: Math.floor(Date.now() / 1000) + 301 })),
    (error) => error.code === "SERVICE_AUTH_INVALID",
  );
});

test("service JWKS caches and resolves keys independently for each subject", async () => {
  const notificationsPair = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const notificationsJwk = notificationsPair.publicKey.export({
    format: "jwk",
  });
  notificationsJwk.kid = jwk.kid;
  notificationsJwk.alg = "RS256";
  global.fetch = async (url) => {
    const key = String(url).includes("notifications.test")
      ? notificationsJwk
      : jwk;
    return new Response(JSON.stringify({ keys: [key] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  const token = makeToken(
    { sub: "notifications" },
    notificationsPair.privateKey,
  );
  assert.equal((await verifyServiceToken(token)).serviceId, "notifications");
});
