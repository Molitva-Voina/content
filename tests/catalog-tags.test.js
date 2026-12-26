const test = require("node:test");
const assert = require("node:assert/strict");
const repo = require("../src/repositories/content-repository");
const {
  createTag,
  tagFilter,
  validateTagIds,
} = require("../src/services/catalog-tags");
const prayers = require("../src/services/prayer-catalog-service");
const library = require("../src/services/library-service");

test("catalog tags normalize Russian spelling and reject unsupported names", async (t) => {
  const actor = { userId: 7n };
  t.mock.method(repo, "create", async (model, { data }) => {
    assert.equal(model, "catalogTag");
    return data;
  });
  assert.deepEqual(await createTag({ name: "  Помощь   в учёбе  " }, actor), {
    name: "Помощь в учёбе",
    normalizedName: "помощь в учебе",
    createdByUserId: 7n,
  });
  for (const name of ["", " ", "<script>", "а".repeat(61)])
    await assert.rejects(createTag({ name }, actor));
  await assert.rejects(createTag({ name: "Тег", createdByUserId: 1 }, actor));
});

test("prayers and books require one to five different known identifiers", async (t) => {
  t.mock.method(repo, "count", async (model, { where }) => {
    assert.equal(model, "catalogTag");
    return where.id.in.filter((id) => id <= 5).length;
  });
  await assert.rejects(validateTagIds(undefined), { code: "TAG_IDS_INVALID" });
  await assert.rejects(validateTagIds([]), { code: "TAG_IDS_INVALID" });
  await validateTagIds([1]);
  await validateTagIds([1, 2, 3, 4, 5]);
  for (const tagIds of [
    [],
    null,
    1,
    [1, 1],
    ["1"],
    [6],
    [0],
    [1, 2, 3, 4, 5, 6],
  ]) {
    await assert.rejects(prayers.updatePrayer(1n, { tagIds }, {}), {
      statusCode: 422,
    });
    await assert.rejects(library.updateBook(1n, { tagIds }, {}), {
      statusCode: 422,
    });
  }
});

test("tag-only search works alongside text and publication filters, before pagination", async (t) => {
  const pagination = { skip: 12, limit: 12, sort: "name", order: "asc" };
  t.mock.method(repo, "count", async () => 1);
  const query = t.mock.method(repo, "findMany", async () => []);
  await prayers.searchPublishedPrayers(undefined, pagination, "1");
  await library.listPublishedBooks(
    { tagId: "1", category: "books" },
    pagination,
  );
  for (const {
    arguments: [, args],
  } of query.mock.calls) {
    assert.equal(args.skip, 12);
    assert.deepEqual(args.where.tagIds, { has: 1 });
    assert.equal(args.where.status, "PUBLISHED");
    assert.ok(args.where.category);
    assert.equal(args.where.OR, undefined);
    assert.equal(args.select.tagIds, true);
  }
  await assert.rejects(prayers.searchPublishedPrayers(undefined, pagination));
  for (const id of ["", "0", "1.5", "2147483648", ["1"]])
    assert.throws(() => tagFilter(id));
});
