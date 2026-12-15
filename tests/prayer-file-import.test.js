const test = require("node:test");
const assert = require("node:assert/strict");
const {
  detectFile,
  normalizeTree,
  JSON_MIME,
  DOCX_MIME,
} = require("../src/services/prayer-file-import-service");
const { parseDocxPrayerTree } = require("../src/services/docx-prayer-parser");

const sampleDocx = require("./sample-docx");

test("file importer detects actual JSON and rejects a false declared MIME", () => {
  const buffer = Buffer.from('{"categoryId":"7","items":[]}');
  assert.equal(detectFile(buffer, JSON_MIME), JSON_MIME);
  assert.throws(
    () => detectFile(buffer, DOCX_MIME),
    (error) => error.code === "PRAYER_IMPORT_MIME_MISMATCH",
  );
});

test("DOCX is verified as OpenXML and parsed into category/prayer tree", () => {
  const buffer = sampleDocx();
  assert.equal(detectFile(buffer, DOCX_MIME), DOCX_MIME);
  const dataset = parseDocxPrayerTree(buffer);
  assert.equal(dataset.categories[0].slug, "utrennie-molitvy");
  assert.equal(dataset.categories[0].prayers[0].name, "Молитва первая");
  assert.equal(dataset.categories[0].prayers[0].body, "Текст молитвы");
});

test("tree normalization assigns stable source IDs for an atomic import run", () => {
  const normalized = normalizeTree({
    categories: [
      {
        name: "Утренние",
        slug: "utrennie",
        prayers: [{ name: "Первая", body: "Текст" }],
        categories: [],
      },
    ],
  });
  assert.equal(normalized.categories[0].sourceItemId, "category:utrennie");
  assert.equal(normalized.prayers[0].sourceItemId, "prayer:utrennie:1");
});
