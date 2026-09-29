const test = require("node:test");
const assert = require("node:assert/strict");
const repo = require("../src/repositories/content-repository");
const prayers = require("../src/services/prayer-catalog-service");

test("DOCX prayer import validates and creates all prayers in one transaction", async () => {
  const originals = {
    findUnique: repo.findUnique,
    transaction: repo.transaction,
    create: repo.create,
  };
  const created = [];
  const workflowEvents = [];
  let transactionCalls = 0;
  try {
    repo.findUnique = async () => ({ id: 7n, name: "Утренние" });
    repo.transaction = async (work) => {
      transactionCalls += 1;
      return work({ transaction: true });
    };
    repo.create = async (model, args) => {
      if (model === "workflowEvent") {
        workflowEvents.push(args.data);
        return args.data;
      }
      assert.equal(model, "prayerText");
      const item = {
        id: BigInt(created.length + 1),
        ...args.data,
        status: "DRAFT",
        category: { id: 7n, name: "Утренние" },
      };
      created.push(item);
      return item;
    };

    const result = await prayers.importPrayers(
      {
        categoryId: "7",
        sourceFilename: "молитвослов.docx",
        items: [
          {
            name: "Первая молитва",
            body: "Текст первой молитвы",
            bodyHtml:
              '<p><a href="https://example.org">Текст первой молитвы</a></p>',
            sortOrder: 10,
          },
          {
            name: "Вторая молитва",
            body: "Текст второй молитвы",
            bodyHtml:
              '<h2>Начало</h2><p style="font-family: Times New Roman">Текст второй молитвы</p>',
            sortOrder: 20,
          },
        ],
      },
      { userId: 11n, permissions: new Set(["content.catalog.manage"]) },
    );

    assert.equal(transactionCalls, 1);
    assert.equal(result.length, 2);
    assert.equal(created.length, 2);
    assert.equal(workflowEvents.length, 2);
    assert.equal(workflowEvents[0].metadata.source, "docx");
    assert.match(workflowEvents[0].comment, /молитвослов\.docx/);
    assert.match(created[0].bodyHtml, /https:\/\/example\.org/);
  } finally {
    Object.assign(repo, originals);
  }
});

test("DOCX prayer import rejects an empty batch", async () => {
  await assert.rejects(
    () =>
      prayers.importPrayers(
        { categoryId: "7", items: [] },
        { userId: 11n, permissions: new Set() },
      ),
    (error) => error?.code === "PRAYER_IMPORT_ITEMS_INVALID",
  );
});
