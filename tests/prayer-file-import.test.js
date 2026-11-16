const test = require("node:test");
const assert = require("node:assert/strict");
const {
  detectFile,
  normalizeTree,
  JSON_MIME,
  DOCX_MIME,
} = require("../src/services/prayer-file-import-service");
const { parseDocxPrayerTree } = require("../src/services/docx-prayer-parser");

function storedZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [filename, content] of Object.entries(files)) {
    const name = Buffer.from(filename);
    const data = Buffer.from(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const centralDirectory = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralDirectory, eocd]);
}

function sampleDocx() {
  const paragraph = (style, text) =>
    `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
  return storedZip({
    "[Content_Types].xml":
      '<Types><Override ContentType="application/vnd.openxmlformats-officedocument.' +
      'wordprocessingml.document.main+xml"/></Types>',
    "word/document.xml":
      `<w:document><w:body>${paragraph("Heading1", "Утренние молитвы")}` +
      `${paragraph("Heading3", "Молитва первая")}${paragraph("Normal", "Текст молитвы")}</w:body></w:document>`,
  });
}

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
