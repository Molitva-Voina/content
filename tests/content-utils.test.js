const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeDomain,
  sanitizeRichTextHtml,
  stripUnsafeHtml,
} = require("../src/utils/content");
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

test("prayer rich text sanitizer keeps formatting and rejects active content", () => {
  const clean = sanitizeRichTextHtml(
    '<h2 style="font-family: EB Garamond; font-size: 28px; color: red">Title</h2>' +
      '<p onclick="steal()"><strong>Bold</strong> <a href="java&#x73;cript:alert(1)">bad</a>' +
      ' <a href="https://example.org" target="evil">safe</a></p><svg><script>x</script></svg>',
  );
  assert.equal(
    clean,
    "<h2 style=\"font-family: 'EB Garamond', Georgia, serif; font-size: 28px\">Title</h2>" +
      "<p><strong>Bold</strong> <a>bad</a> " +
      '<a href="https://example.org" target="_blank" rel="noopener noreferrer">safe</a></p>',
  );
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
