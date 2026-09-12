const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

process.env.JWT_SECRET = "unit-test-secret";
process.env.JWT_ISSUER = "molitva-identity";
process.env.JWT_AUDIENCE = "content";

const { authenticateToken } = require("../src/integrations/identity-client");

function token(claims) {
  const header = Buffer.from(
    JSON.stringify({ alg: "HS256", typ: "JWT" }),
  ).toString("base64url");
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const signature = crypto
    .createHmac("sha256", process.env.JWT_SECRET)
    .update(`${header}.${payload}`)
    .digest("base64url");
  return `${header}.${payload}.${signature}`;
}

test("verified JWT provides logical user ID and permissions", async () => {
  const actor = await authenticateToken(
    token({
      iss: "molitva-identity",
      aud: "content",
      exp: Math.floor(Date.now() / 1000) + 60,
      sub: "42",
      permissions: ["content.catalog.manage"],
    }),
  );
  assert.equal(actor.userId, 42n);
  assert.equal(actor.permissions.has("content.catalog.manage"), true);
});

test("JWT with wrong audience is rejected", async () => {
  await assert.rejects(
    authenticateToken(
      token({
        iss: "molitva-identity",
        aud: "identity",
        exp: Math.floor(Date.now() / 1000) + 60,
        sub: "42",
      }),
    ),
    (error) => error.statusCode === 401 && error.code === "AUTH_INVALID",
  );
});

test("blocked user claim is rejected", async () => {
  await assert.rejects(
    authenticateToken(
      token({
        iss: "molitva-identity",
        aud: "content",
        exp: Math.floor(Date.now() / 1000) + 60,
        sub: "42",
        status: "blocked",
      }),
    ),
    (error) => error.statusCode === 401 && error.code === "AUTH_INVALID",
  );
});
