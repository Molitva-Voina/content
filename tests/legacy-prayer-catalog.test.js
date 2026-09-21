const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const migrationPath = path.resolve(
  __dirname,
  "../src/api/models/migrations/0007_legacy_prayer_catalog/migration.sql",
);

test("legacy prayer catalog migration imports every category and prayer once", () => {
  const migration = fs.readFileSync(migrationPath, "utf8");
  const categories = [
    "Главные молитвы",
    "Фрагменты Богослужений",
    "На разные случаи жизни",
    "Тестовая категория",
    "Молитвы святым",
  ];
  const prayers = [
    "Отче наш",
    "С нами Бог",
    "Молитва Богородице о семье",
    "Собору двенадцати Апостолов",
    "Преподобному Пафнутию, игумену Боровскому",
    "Святому великомученику и Победоносцу Георгию",
    "Символ веры",
  ];

  for (const name of [...categories, ...prayers])
    assert.match(migration, new RegExp(name));
  assert.equal(
    new Set(migration.match(/\$legacy_prayer_\d+\$/g)).size,
    prayers.length,
  );
  assert.match(
    migration,
    /WHERE NOT EXISTS[\s\S]+LOWER\(existing\.name\) = LOWER\(source\.name\)/,
  );
  assert.match(migration, /status = 'published'/);
});
