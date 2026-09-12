const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeDomain, stripUnsafeHtml } = require("../src/utils/content");
const {
  render,
  validateTemplateSyntax,
} = require("../src/services/email-template-service");

test("domain normalization removes protocol, port and trailing dot", () => {
  assert.equal(normalizeDomain("HTTPS://Example.ORG.:443"), "example.org");
  assert.throws(
    () => normalizeDomain("https://example.org/path"),
    (error) => error.code === "DOMAIN_INVALID",
  );
});

test("HTML sanitizer removes scripts and inline event handlers", () => {
  const clean = stripUnsafeHtml(
    '<p onclick="x()">ok</p><script>alert(1)</script>',
  );
  assert.equal(clean, "<p>ok</p>");
});

test("template engine applies allowlist and escapes HTML without eval", () => {
  const template = {
    subject: "Hello {{name}}",
    bodyHtml: "<b>{{name}}</b>",
    bodyText: "{{name}}",
    allowedVariables: ["name"],
  };
  validateTemplateSyntax(template);
  assert.deepEqual(render(template, { name: "<Admin>" }), {
    subject: "Hello <Admin>",
    bodyHtml: "<b>&lt;Admin&gt;</b>",
    bodyText: "<Admin>",
  });
  assert.throws(
    () => render(template, { name: "A", unexpected: "B" }),
    (error) => error.code === "TEMPLATE_VARIABLE_UNKNOWN",
  );
  assert.throws(
    () => render(template, {}),
    (error) => error.code === "TEMPLATE_VARIABLE_MISSING",
  );
});
