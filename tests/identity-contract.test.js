const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

process.env.JWT_ISSUER = "identity";
process.env.JWT_AUDIENCE = "molitva-api";
process.env.IDENTITY_BASE_URL = "http://identity.test";
process.env.IDENTITY_ACCESS_JWKS_URL =
  "http://identity.test/.well-known/jwks.json";

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
process.env.CONTENT_SERVICE_PRIVATE_KEY = privateKey
  .export({ format: "pem", type: "pkcs8" })
  .toString();
process.env.CONTENT_SERVICE_KEY_ID = "content-key";
process.env.CONTENT_SERVICE_SUBJECT = "content";
process.env.SERVICE_JWT_ISSUER = "molitva-services";
process.env.IDENTITY_SERVICE_AUDIENCE = "identity-internal";
process.env.SERVICE_JWT_TTL_SECONDS = "120";
const jwk = publicKey.export({ format: "jwk" });
jwk.kid = "rotated-key";
jwk.alg = "RS256";
jwk.use = "sig";

const sign = (subject = "42") => {
  const header = Buffer.from(
    JSON.stringify({ alg: "RS256", typ: "JWT", kid: jwk.kid }),
  ).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      iss: "identity",
      aud: "molitva-api",
      exp: Math.floor(Date.now() / 1000) + 60,
      sub: subject,
    }),
  ).toString("base64url");
  const signature = crypto
    .sign("RSA-SHA256", Buffer.from(`${header}.${payload}`), privateKey)
    .toString("base64url");
  return `${header}.${payload}.${signature}`;
};

const {
  authenticateToken,
  assertAssignableUser,
} = require("../src/integrations/identity-client");

test("Identity envelope, claims.sub, permissions and unknown-kid refresh follow the real contract", async () => {
  let jwksCalls = 0;
  let introspectionBody;
  let serviceClaims;
  let serviceJwt;
  global.fetch = async (url, options = {}) => {
    if (String(url).includes("jwks")) {
      jwksCalls += 1;
      return new Response(
        JSON.stringify({ keys: jwksCalls === 1 ? [] : [jwk] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    serviceJwt = options.headers.authorization.slice(7);
    serviceClaims = JSON.parse(
      Buffer.from(serviceJwt.split(".")[1], "base64url").toString("utf8"),
    );
    introspectionBody = JSON.parse(options.body);
    return new Response(
      JSON.stringify({
        data: {
          active: true,
          claims: { sub: "42", status: "ACTIVE" },
          roles: ["admin"],
          permissions: ["content.requests.manage"],
        },
        meta: { requestId: "identity-request" },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  const accessToken = sign();
  const actor = await authenticateToken(accessToken, { fresh: true });
  assert.equal(jwksCalls, 2);
  assert.deepEqual(introspectionBody, { token: accessToken });
  assert.equal(serviceClaims.iss, "molitva-services");
  assert.equal(serviceClaims.aud, "identity-internal");
  assert.equal(serviceClaims.sub, "content");
  assert.equal(serviceClaims.scope, "identity.auth.introspect");
  assert.ok(serviceClaims.exp - serviceClaims.iat <= 300);
  const serviceParts = serviceJwt.split(".");
  assert.equal(
    crypto.verify(
      "RSA-SHA256",
      Buffer.from(`${serviceParts[0]}.${serviceParts[1]}`),
      publicKey,
      Buffer.from(serviceParts[2], "base64url"),
    ),
    true,
  );
  assert.equal(actor.userId, 42n);
  assert.equal(actor.permissions.has("content.requests.manage"), true);
});

test("assignee lookup uses /context, unwraps data and requires ACTIVE permission holder", async () => {
  let requestedUrl;
  let serviceScope;
  global.fetch = async (url, options = {}) => {
    requestedUrl = String(url);
    const serviceJwt = options.headers.authorization.slice(7);
    serviceScope = JSON.parse(
      Buffer.from(serviceJwt.split(".")[1], "base64url").toString("utf8"),
    ).scope;
    return new Response(
      JSON.stringify({
        data: { status: "ACTIVE", permissions: ["content.requests.manage"] },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  assert.equal(await assertAssignableUser(77n), true);
  assert.equal(
    requestedUrl,
    "http://identity.test/internal/v1/users/77/context",
  );
  assert.equal(serviceScope, "identity.users.context.read");
});

test("inactive or unavailable Identity fails closed for a fresh mutation check", async () => {
  global.fetch = async () =>
    new Response(
      JSON.stringify({
        data: {
          active: false,
          claims: { sub: "43", status: "BLOCKED" },
          permissions: [],
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  await assert.rejects(
    authenticateToken(sign("43"), { fresh: true }),
    (error) => error.statusCode === 401 && error.code === "TOKEN_INACTIVE",
  );

  global.fetch = async () => {
    throw new Error("Identity is down");
  };
  await assert.rejects(
    authenticateToken(sign("44"), { fresh: true }),
    (error) =>
      error.statusCode === 503 && error.code === "IDENTITY_UNAVAILABLE",
  );
});
