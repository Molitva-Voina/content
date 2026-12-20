const test = require("node:test");
const assert = require("node:assert/strict");
const repo = require("../src/repositories/content-repository");
const { listPublishedPrayerOptions, searchPublishedPrayers } = require("../src/services/prayer-catalog-service");
const { listPublishedBooks } = require("../src/services/library-service");

const pagination = { skip: 20, limit: 20, sort: "publishedAt", order: "desc" };

function recordQuery(t, expectedModel) {
  let query;
  t.mock.method(repo, "findMany", async (model, args) => {
    assert.equal(model, expectedModel);
    query = args;
    return [];
  });
  t.mock.method(repo, "count", async (model, args) => {
    assert.equal(model, expectedModel);
    assert.deepEqual(args.where, query.where);
    return 40;
  });
  return () => {
    assert.equal(query.where.status, "PUBLISHED");
    assert.equal(query.skip, 20);
    assert.equal(query.take, 20);
    return query;
  };
}

test("broadcast prayer choices and prayer search cover the same published catalog", async (t) => {
  const query = recordQuery(t, "prayerText");
  await listPublishedPrayerOptions(pagination);
  const choices = query();
  assert.deepEqual(choices.select, { id: true, name: true, categoryId: true });
  assert.equal(choices.where.category.status, "PUBLISHED");
  assert.deepEqual(choices.orderBy.at(-1), { id: "asc" });
  await assert.rejects(searchPublishedPrayers("а", pagination));
  const result = await searchPublishedPrayers("Мир_100%", pagination);
  const search = query();
  assert.equal(result.total, 40);
  assert.deepEqual(search.where.category, choices.where.category);
  assert.ok(search.select.category);
  const contains = { contains: "Мир\\_100\\%", mode: "insensitive" };
  assert.deepEqual(search.where.OR, [{ name: contains }, { body: contains }]);
  assert.deepEqual(search.orderBy.at(-1), { id: "asc" });
});

test("book search filters both the page and total by phrase and selected category", async (t) => {
  const query = recordQuery(t, "libraryBook");
  await listPublishedBooks({ q: " Житие ", category: "history" }, pagination);
  const { where, orderBy } = query();
  assert.deepEqual(where.category, { slug: "history", isActive: true });
  const contains = { contains: "Житие", mode: "insensitive" };
  assert.deepEqual(where.OR, [{ name: contains }, { description: contains }]);
  assert.deepEqual(orderBy, [{ publishedAt: "desc" }, { id: "desc" }]);
});

test("text and catalog tags can be combined without breaking a tag-only home query", async (t) => {
  const query = recordQuery(t, "prayerText");
  await searchPublishedPrayers(undefined, pagination, "7");
  assert.deepEqual(query().where.tagIds, { has: 7 });
  assert.equal(query().where.OR, undefined);
  await searchPublishedPrayers("воин", pagination, "7");
  assert.deepEqual(query().where.tagIds, { has: 7 });
  assert.equal(query().where.OR[0].name.contains, "воин");
});

test("book search respects tags, category and home reader metrics together", async (t) => {
  const query = recordQuery(t, "libraryBook");
  await listPublishedBooks({ q: "житие", category: "history", tagId: "7", readers: "30d" }, pagination);
  const { where, select } = query();
  assert.deepEqual(where.tagIds, { has: 7 });
  assert.equal(where.category.slug, "history");
  assert.equal(where.OR[0].name.contains, "житие");
  assert.ok(select._count.select.readers.where.lastReadAt.gte instanceof Date);
});
