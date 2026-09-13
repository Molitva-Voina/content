const test = require("node:test");
const assert = require("node:assert/strict");
const app = require("../src/app");
const cms = require("../src/services/cms-service");
const { errors } = require("../src/errors/app-error");

test("health is independent from database and returns security/request headers", async () => {
  const server = app.listen(0);
  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/health`,
    );
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.data.status, "ok");
    assert.ok(body.meta.requestId);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("admin endpoint requires authentication before database access", async () => {
  const server = app.listen(0);
  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/v1/admin/prayers`,
    );
    const body = await response.json();
    assert.equal(response.status, 401);
    assert.equal(body.error.code, "AUTH_REQUIRED");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("unknown route uses unified error contract", async () => {
  const server = app.listen(0);
  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/missing`,
    );
    const body = await response.json();
    assert.equal(response.status, 404);
    assert.equal(body.error.code, "RESOURCE_NOT_FOUND");
    assert.ok(body.error.requestId);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("SEO lookup errors keep the JSON error content type", async () => {
  const originalBuildSitemap = cms.buildSitemap;
  cms.buildSitemap = async () => {
    throw errors.notFound("SEO_DOMAIN_NOT_FOUND", "Домен не найден");
  };
  const server = app.listen(0);
  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/sitemap.xml`,
    );
    const body = await response.json();
    assert.equal(response.status, 404);
    assert.match(response.headers.get("content-type"), /^application\/json/);
    assert.equal(body.error.code, "SEO_DOMAIN_NOT_FOUND");
  } finally {
    cms.buildSitemap = originalBuildSitemap;
    await new Promise((resolve) => server.close(resolve));
  }
});
