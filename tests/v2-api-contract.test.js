const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

process.env.JWT_SECRET = "v2-api-test-secret";
process.env.JWT_ISSUER = "identity";
process.env.JWT_AUDIENCE = "molitva-api";
process.env.INTERNAL_SERVICE_TOKEN = "v2-internal-test-secret";
process.env.METRICS_BEARER_TOKEN = "v2-monitoring-test-secret";

const app = require("../src/app");

function token(overrides = {}) {
  const header = Buffer.from(
    JSON.stringify({ alg: "HS256", typ: "JWT" }),
  ).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      iss: "identity",
      aud: "molitva-api",
      exp: Math.floor(Date.now() / 1000) + 60,
      sub: "42",
      permissions: [],
      ...overrides,
    }),
  ).toString("base64url");
  const signature = crypto
    .createHmac("sha256", process.env.JWT_SECRET)
    .update(`${header}.${payload}`)
    .digest("base64url");
  return `${header}.${payload}.${signature}`;
}

async function withServer(work) {
  const server = app.listen(0);
  try {
    return await work(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("public representation and ETag are identical for anonymous and authenticated readers", async () =>
  withServer(async (base) => {
    const anonymous = await fetch(`${base}/api/v1/meta`);
    const authenticated = await fetch(`${base}/api/v1/meta`, {
      headers: { authorization: `Bearer ${token()}` },
    });
    assert.equal(anonymous.status, 200);
    assert.equal(authenticated.status, 200);
    assert.deepEqual(
      (await anonymous.json()).data,
      (await authenticated.json()).data,
    );
    assert.equal(
      anonymous.headers.get("etag"),
      authenticated.headers.get("etag"),
    );
    assert.equal(
      anonymous.headers.get("cache-control"),
      "public, max-age=0, must-revalidate",
    );
  }));

test("conditional public GET returns 304 with cache contract headers", async () =>
  withServer(async (base) => {
    const first = await fetch(`${base}/api/v1/meta`);
    const etag = first.headers.get("etag");
    const second = await fetch(`${base}/api/v1/meta`, {
      headers: { "if-none-match": etag },
    });
    assert.equal(second.status, 304);
    assert.equal(second.headers.get("etag"), etag);
    assert.equal(
      second.headers.get("cache-control"),
      "public, max-age=0, must-revalidate",
    );
    assert.match(second.headers.get("vary"), /Origin/);
  }));

test("presented invalid credentials never downgrade to anonymous", async () =>
  withServer(async (base) => {
    const malformed = await fetch(`${base}/api/v1/meta`, {
      headers: { authorization: "Basic abc" },
    });
    const invalidSignature = await fetch(`${base}/api/v1/meta`, {
      headers: {
        authorization: `Bearer ${token().replace(/\.[^.]+$/, ".invalid")}`,
      },
    });
    const wrongAudience = await fetch(`${base}/api/v1/meta`, {
      headers: { authorization: `Bearer ${token({ aud: "prayer-guest" })}` },
    });
    const blockedClaims = await fetch(`${base}/api/v1/meta`, {
      headers: { authorization: `Bearer ${token({ status: "blocked" })}` },
    });
    assert.equal(malformed.status, 401);
    assert.equal((await malformed.json()).error.code, "AUTH_INVALID");
    assert.equal(invalidSignature.status, 401);
    assert.equal((await invalidSignature.json()).error.code, "AUTH_INVALID");
    assert.equal(wrongAudience.status, 401);
    assert.equal((await wrongAudience.json()).error.code, "AUTH_INVALID");
    assert.equal(blockedClaims.status, 401);
    assert.equal((await blockedClaims.json()).error.code, "AUTH_INVALID");
  }));

test("personal prayers are absent from the default runtime and public OpenAPI", async () =>
  withServer(async (base) => {
    const response = await fetch(`${base}/api/v1/me/personal-prayers`);
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error.code, "RESOURCE_NOT_FOUND");
    const specification = require("node:fs").readFileSync(
      "openapi.yaml",
      "utf8",
    );
    assert.doesNotMatch(specification, /^  \/api\/v1\/me\/personal-prayers/m);
  }));

test("anonymous contact mutation reaches validation and private responses are not cached", async () =>
  withServer(async (base) => {
    const anonymous = await fetch(`${base}/api/v1/contact-requests`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(anonymous.status, 400);
    assert.equal((await anonymous.json()).error.code, "VALIDATION_FAILED");
    assert.equal(anonymous.headers.get("cache-control"), "private, no-store");

    const invalidBody = await fetch(`${base}/api/v1/contact-requests`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token()}`,
      },
      body: "{}",
    });
    assert.equal(invalidBody.status, 400);
    assert.equal(invalidBody.headers.get("cache-control"), "private, no-store");
  }));

test("user JWT is not accepted as an internal service credential", async () =>
  withServer(async (base) => {
    const response = await fetch(`${base}/internal/metrics`, {
      headers: { authorization: `Bearer ${token()}` },
    });
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error.code, "METRICS_TOKEN_INVALID");
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }));

test("monitoring bearer exposes labeled request counter and duration histogram", async () =>
  withServer(async (base) => {
    await fetch(`${base}/health`);
    const missing = await fetch(`${base}/internal/metrics`);
    assert.equal(missing.status, 401);
    const response = await fetch(`${base}/internal/metrics`, {
      headers: { authorization: `Bearer ${process.env.METRICS_BEARER_TOKEN}` },
    });
    const body = await response.text();
    assert.equal(response.status, 200);
    assert.match(
      body,
      /content_http_requests_total\{method="GET",route="\/health",status_class="2xx"\} \d+/,
    );
    assert.match(
      body,
      /# TYPE content_http_request_duration_seconds histogram/,
    );
    assert.match(
      body,
      /content_http_request_duration_seconds_bucket\{method="GET",route="\/health",status_class="2xx",le="\+Inf"\} \d+/,
    );
  }));

test("landing revision access is independent from general CMS and publishing rights", async (t) => {
  const repo = require("../src/repositories/content-repository");
  const landingCms = require("../src/services/landing-cms-service");
  t.mock.method(repo, "findUnique", (model, { where }) => {
    const page = { slug: where.id === 1n ? "landing" : "about" };
    return model === "page" ? page : { page };
  });
  t.mock.method(landingCms, "getEditor", async () => ({ sectionTypes: [] }));
  const publish = t.mock.method(landingCms, "publishRevision", async () => ({
    status: "PUBLISHED",
  }));
  await withServer(async (base) => {
    const access = (route, permissions, method = "GET") =>
      fetch(base + "/api/v1/admin/" + route, {
        method,
        headers: { authorization: `Bearer ${token({ permissions })}` },
      });
    const general = ["content.cms.manage", "content.review", "content.publish"];
    const editor = ["content.landing.manage"];
    assert.equal((await access("pages/1/editor", general)).status, 403);
    assert.equal(
      (await access("page-revisions/1/publish", general, "POST")).status,
      403,
    );
    assert.equal((await access("pages/1/editor", editor)).status, 200);
    assert.equal(
      (await access("page-revisions/1/publish", editor, "POST")).status,
      200,
    );
    assert.equal(publish.mock.callCount(), 1);
    assert.equal((await access("pages/2/editor", editor)).status, 403);
    assert.equal((await access("pages/2/editor", general)).status, 200);
  });
});
