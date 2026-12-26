const test = require("node:test");
const assert = require("node:assert/strict");
const repo = require("../src/repositories/content-repository");
const prayers = require("../src/services/prayer-catalog-service");

const actor = { userId: 11n, permissions: new Set(["content.catalog.manage"]) };

function mockImportRepository() {
  const originals = {
    count: repo.count,
    findUnique: repo.findUnique,
    findMany: repo.findMany,
    transaction: repo.transaction,
    create: repo.create,
    update: repo.update,
  };
  const state = {
    prayers: [],
    runs: [],
    workflowEvents: [],
    transactionCalls: 0,
  };

  repo.count = async (model) => (model === "catalogTag" ? 1 : 0);
  repo.findUnique = async (model, args) => {
    if (model === "prayerCategory")
      return { id: 7n, parentId: null, name: "Утренние" };
    if (model === "prayerImportRun")
      return (
        state.runs.find(
          (run) => run.idempotencyKeyHash === args.where.idempotencyKeyHash,
        ) ?? null
      );
    return null;
  };
  repo.findMany = async (model) =>
    model === "prayerText" ? [...state.prayers] : [];
  repo.transaction = async (work) => {
    state.transactionCalls += 1;
    return work({ transaction: true });
  };
  repo.create = async (model, args) => {
    if (model === "workflowEvent") {
      state.workflowEvents.push(args.data);
      return args.data;
    }
    if (model === "prayerImportRun") {
      const run = {
        id: `00000000-0000-4000-8000-${String(state.runs.length + 1).padStart(12, "0")}`,
        summary: {},
        report: [],
        ...args.data,
      };
      state.runs.push(run);
      return run;
    }
    assert.equal(model, "prayerText");
    const item = {
      id: BigInt(state.prayers.length + 1),
      status: "DRAFT",
      ...args.data,
      category: { id: 7n, name: "Утренние" },
    };
    state.prayers.push(item);
    return item;
  };
  repo.update = async (model, args) => {
    if (model === "prayerImportRun") {
      const run = state.runs.find((item) => item.id === args.where.id);
      Object.assign(run, args.data);
      return run;
    }
    const item = state.prayers.find((entry) => entry.id === args.where.id);
    Object.assign(item, args.data);
    return item;
  };

  return { state, restore: () => Object.assign(repo, originals) };
}

const payload = {
  categoryId: "7",
  sourceKey: "legacy:prayer-book",
  tagIds: [1],
  sourceFilename: "молитвослов.docx",
  items: [
    {
      sourceItemId: "legacy-1",
      name: "Первая молитва",
      body: "Текст первой молитвы\r\n",
      bodyHtml: '<p><a href="https://example.org">Текст первой молитвы</a></p>',
      sortOrder: 10,
    },
    {
      sourceItemId: "legacy-2",
      name: "Вторая молитва",
      body: "Текст второй молитвы",
      bodyHtml:
        '<h2>Начало</h2><p style="font-family: Times New Roman">Текст второй молитвы</p>',
      sortOrder: 20,
    },
  ],
};

test("prayer import is transactional, observable and idempotent", async () => {
  const mock = mockImportRepository();
  try {
    await assert.rejects(
      prayers.importPrayers({ ...payload, tagIds: [] }, actor, "empty"),
      { code: "TAG_IDS_INVALID" },
    );
    const first = await prayers.importPrayers(payload, actor, "run-1");
    assert.equal(first.created, 2);
    assert.deepEqual(mock.state.prayers[0].tagIds, [1]);
    assert.equal(first.updated, 0);
    assert.equal(first.rejected, 0);
    assert.equal(first.report.length, 2);
    assert.equal(mock.state.prayers.length, 2);
    assert.equal(mock.state.workflowEvents.length, 2);
    assert.equal(
      mock.state.workflowEvents[0].metadata.sourceKey,
      "legacy:prayer-book",
    );
    assert.match(mock.state.workflowEvents[0].comment, /молитвослов\.docx/);
    assert.match(mock.state.prayers[0].bodyHtml, /https:\/\/example\.org/);
    assert.equal(mock.state.prayers[0].body, "Текст первой молитвы");

    const replay = await prayers.importPrayers(payload, actor, "run-1");
    assert.equal(replay.replay, true);
    assert.equal(replay.importRunId, first.importRunId);
    assert.equal(mock.state.prayers.length, 2);

    const repeatedSource = await prayers.importPrayers(payload, actor, "run-2");
    assert.equal(repeatedSource.created, 0);
    assert.equal(repeatedSource.skipped, 2);
    assert.equal(mock.state.prayers.length, 2);
    assert.equal(mock.state.transactionCalls, 2);
  } finally {
    mock.restore();
  }
});

test("reimport fills missing tags and preserves the tags already assigned by an editor", async () => {
  const mock = mockImportRepository();
  try {
    await prayers.importPrayers(payload, actor, "initial");
    mock.state.prayers[0].tagIds = [2, 3];
    mock.state.prayers[1].tagIds = [];
    const result = await prayers.importPrayers(
      { ...payload, mode: "upsert" },
      actor,
      "refresh",
    );
    assert.equal(result.updated, 2);
    assert.deepEqual(mock.state.prayers.map((p) => p.tagIds), [[2, 3], [1]]);
  } finally {
    mock.restore();
  }
});

test("prayer import dry-run reports actions without changing catalog", async () => {
  const mock = mockImportRepository();
  try {
    const result = await prayers.importPrayers(
      { ...payload, dryRun: true },
      actor,
      "dry-run-1",
    );
    assert.equal(result.dryRun, true);
    assert.equal(result.created, 2);
    assert.equal(mock.state.prayers.length, 0);
    assert.equal(mock.state.runs[0].status, "COMPLETED");
  } finally {
    mock.restore();
  }
});

test("prayer import dry-run predicts duplicates inside the current batch", async () => {
  const mock = mockImportRepository();
  try {
    const duplicateBatch = {
      ...payload,
      items: [
        payload.items[0],
        { ...payload.items[0], sourceItemId: "legacy-duplicate" },
      ],
      dryRun: true,
    };
    const result = await prayers.importPrayers(
      duplicateBatch,
      actor,
      "dry-run-duplicates",
    );
    assert.equal(result.created, 1);
    assert.equal(result.skipped, 1);
    assert.deepEqual(
      result.report.map((item) => item.action),
      ["created", "skipped"],
    );
    assert.equal(mock.state.prayers.length, 0);
  } finally {
    mock.restore();
  }
});

test("failed prayer import remains observable outside the rolled back catalog transaction", async () => {
  const mock = mockImportRepository();
  const transaction = repo.transaction;
  try {
    repo.transaction = async () => {
      throw Object.assign(new Error("database failure"), { code: "P2028" });
    };
    await assert.rejects(
      () => prayers.importPrayers(payload, actor, "failed-run"),
      (error) => error?.code === "P2028" && Boolean(error.importRunId),
    );
    assert.equal(mock.state.runs.length, 1);
    assert.equal(mock.state.runs[0].status, "FAILED");
    assert.equal(mock.state.runs[0].failure.code, "P2028");
  } finally {
    repo.transaction = transaction;
    mock.restore();
  }
});

test("prayer import rejects an empty batch", async () => {
  await assert.rejects(
    () => prayers.importPrayers({ categoryId: "7", items: [] }, actor),
    (error) => error?.code === "PRAYER_IMPORT_ITEMS_INVALID",
  );
});
