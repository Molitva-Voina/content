const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const migrationPath = path.join(
  __dirname,
  "../src/api/models/migrations/0021_email_templates_light_blue_refresh/migration.sql",
);
const migration = fs.readFileSync(migrationPath, "utf8");

const expectedCodes = [
  "identity.email-verification",
  "identity.password-reset",
  "identity.email-change",
  "identity.account-invitation",
  "identity.security-status-changed",
  "identity.account-review-decision",
  "prayer.session-reminder",
  "prayer.session-started",
  "prayer.session-changed",
  "prayer.approval-requested",
  "prayer.approval-decided",
];

test("email refresh migrates every system template to the light blue design", () => {
  for (const code of expectedCodes) {
    const [namespace, localName] = code.split(".", 2);
    assert.ok(
      migration.includes(`'${code}'`) || migration.includes(`'${namespace}.' || '${localName}'`),
      `missing template ${code}`,
    );
  }
  assert.match(migration, /background:#f4f6fb/);
  assert.match(migration, /background:#465d9f/);
  assert.doesNotMatch(migration, /#0b0c0e|#15171b|#c5a55a|color-scheme[^>]*dark/i);
});

test("every prayer email has a direct session link and start has a clear CTA", () => {
  const prayerRows = migration.split(/\n\s*\),\n\s*\(/).filter((row) => row.includes("'prayer."));
  assert.equal(prayerRows.length, 5);
  for (const row of prayerRows) {
    assert.match(row, /https:\/\/molitvavoina\.ru\/sessions\/\{\{sessionId\}\}/);
  }
  const started = prayerRows.find((row) => row.includes("'prayer.session-started'"));
  assert.match(started, /Перейти к молитве/);
  assert.match(started, /href="https:\/\/molitvavoina\.ru\/sessions\/\{\{sessionId\}\}"/);
});
