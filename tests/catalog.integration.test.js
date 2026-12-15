const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const enabled = Boolean(process.env.TEST_DATABASE_URL);
if (enabled) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { prisma: db } = require("../src/config/prisma");
const {
  transitionEntity,
  transitionEntities,
} = require("../src/services/workflow-service");
const {
  deletePrayerCategory,
} = require("../src/services/prayer-catalog-service");
const repo = require("../src/repositories/content-repository");
const actor = {
  userId: 1n,
  permissions: new Set([
    "content.catalog.manage",
    "content.review",
    "content.publish",
  ]),
};
const category = () =>
  db.prayerCategory.create({
    data: {
      slug: randomUUID(),
      name: randomUUID(),
      createdByUserId: actor.userId,
    },
  });
test.after(async () => db.$disconnect());

test(
  "HTTP import uses the same preview options for flat JSON, trees and DOCX",
  { skip: !enabled },
  async (t) => {
    const auth = require("../src/middleware/authenticate");
    t.mock.method(auth, "authenticate", (req, res, next) => {
      req.actor = actor;
      next();
    });
    const server = require("../src/app").listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const { id, slug } = await category();
    const flat = {
      categoryId: String(id),
      items: [
        { name: "Контрольный пример", body: "Текст для проверки импорта" },
      ],
      sourceFilename: "example.json",
    };
    const sourceKey = randomUUID();
    const send = async (input, query, key = randomUUID()) => {
      const url = `http://127.0.0.1:${server.address().port}/api/v1/admin/prayers/import?sourceKey=${sourceKey}&${query}`;
      const doc = Buffer.isBuffer(input);
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": doc
            ? require("../src/services/prayer-file-import-service").DOCX_MIME
            : "application/json",
          "Idempotency-Key": key,
        },
        body: doc ? input : JSON.stringify(input),
      });
      return { status: response.status, ...(await response.json()) };
    };
    const counts = () =>
      Promise.all([
        db.prayerCategory.count(),
        db.prayerText.count(),
        db.outboxEvent.count(),
      ]);
    const before = await counts();
    const key = randomUUID();
    const query = "dryRun=true&mode=upsert&publicationPolicy=PUBLISHED";
    const first = await send(flat, query, key);
    assert.equal(first.status, 201);
    assert.equal(first.data.dryRun, true);
    assert.deepEqual(await counts(), before);
    const run = await db.prayerImportRun.findFirstOrThrow({
      where: { sourceKey },
    });
    assert.equal(run.mode, "upsert");
    assert.equal(run.publicationPolicy, "PUBLISHED");
    assert.equal(run.sourceFilename, "example.json");
    assert.equal((await send(flat, query, key)).status, 200);
    assert.equal((await send({ ...flat, dryRun: false }, query)).status, 400);
    assert.equal(
      (await send({ ...flat, dryRun: true }, "dryRun=false")).status,
      400,
    );
    assert.equal((await send({ ...flat, dryRun: true }, "")).data.dryRun, true);
    for (const input of [
      {
        categories: [
          { name: "Пример", slug: randomUUID(), prayers: flat.items },
        ],
      },
      require("./sample-docx")(),
    ]) {
      const result = await send(input, "dryRun=true");
      assert.equal(result.status, 201);
      assert.equal(result.data.dryRun, true);
    }
    assert.deepEqual(await counts(), before);
    assert.equal((await send(flat, "")).status, 201);
    assert.equal(await db.prayerText.count({ where: { categoryId: id } }), 1);
    const sample = require("./catalog-example.json");
    const destination = await category();
    const input = {
      categoryId: String(destination.id),
      items: sample.items,
      sourceFilename: "sample.json",
    };
    const service = require("../src/services/prayer-catalog-service");
    const preview = await service.importPrayers(
      { ...input, sourceKey, dryRun: true },
      actor,
      randomUUID(),
    );
    const route = await send(input, "dryRun=false");
    assert.equal(route.status, 201);
    const planDestination = await category();
    const site = await send(
      {
        planVersion: 1,
        sourceFilename: "sample.json",
        rootCategoryId: String(planDestination.id),
        prayers: sample.items,
        groups: [],
      },
      "",
    );
    assert.equal(site.status, 201);
    for (const result of [preview, route.data, site.data]) {
      for (const [key, count] of Object.entries(sample.summary))
        assert.equal(result[key], count, key);
      assert.deepEqual(
        result.report.map((row) => row.action),
        sample.actions,
      );
      assert.equal(result.report[2].index, 2);
      assert.ok(result.report[2].reason);
    }
    assert.equal(site.data.report[2].reason, preview.report[2].reason);
    assert.equal(site.data.report[1].reason, preview.report[1].reason);
    assert.equal(route.data.report[2].reason, preview.report[2].reason);
    // A row count alone cannot detect an accidental UPDATE in preview mode.
    const snapshot = () =>
      Promise.all([
        db.prayerCategory.findUniqueOrThrow({ where: { id } }),
        db.prayerText.findMany({ where: { categoryId: id } }),
        db.workflowEvent.count(),
        db.outboxEvent.count(),
      ]);
    const saved = await snapshot();
    const items = [{ ...flat.items[0], body: "Изменённый текст" }];
    const previews = [
      { ...flat, items },
      { categories: [{ slug, name: "Изменённая категория", prayers: items }] },
    ];
    for (const input of previews) {
      const previewKey = randomUUID();
      const result = await send(input, query, previewKey);
      assert.equal(result.status, 201);
      assert.equal(result.data.dryRun, true);
      assert.equal(
        (
          await send(
            input,
            "dryRun=false&mode=upsert&publicationPolicy=PUBLISHED",
            previewKey,
          )
        ).status,
        409,
      );
      assert.deepEqual(await snapshot(), saved);
    }
    assert.equal((await send({ ...flat, items }, "mode=upsert")).status, 201);
    assert.equal((await snapshot())[1][0].body, items[0].body);
  },
);

async function race(model, id, first, second) {
  const pending = [];
  await db.$transaction(
    async (tx) => {
      await repo.lockById(model, id, tx);
      for (const start of [first, second]) {
        pending.push(
          start().then(
            (value) => ({ value }),
            (error) => ({ error }),
          ),
        );
        // Both writers must have reached a database lock before the gate opens.
        const deadline = Date.now() + 3000;
        for (;;) {
          await tx.$executeRaw`SELECT pg_stat_clear_snapshot()`;
          const [row] =
            await tx.$queryRaw`SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE datname=current_database() AND cardinality(pg_blocking_pids(pid))>0`;
          if (row.n >= pending.length) break;
          assert.ok(Date.now() < deadline, "writer did not reach lock");
          await delay(10);
        }
      }
    },
    { timeout: 10000 },
  );
  return Promise.all(pending);
}

test(
  "one decision and one event per submitted document",
  { skip: !enabled },
  async (t) => {
    const data = { createdByUserId: 1n, name: randomUUID() };
    const parent = await db.prayerCategory.create({
      data: {
        ...data,
        slug: randomUUID(),
        status: "PUBLISHED",
        publishedAt: new Date(),
        publishedByUserId: 1n,
      },
    });
    const asset = await db.asset.create({
      data: {
        kind: "BOOK_DOCUMENT",
        storageKey: randomUUID(),
        originalFilename: "test.pdf",
        mimeType: "application/pdf",
        sizeBytes: 12n,
        checksumSha256: "a".repeat(64),
        uploadedByUserId: 1n,
      },
    });
    const domain = await db.seoDomain.create({
      data: { domainName: randomUUID() + ".test", createdByUserId: 1n },
    });
    const type = await db.pageType.create({
      data: { ...data, code: "t" + randomUUID().replaceAll("-", "") },
    });
    for (const [entity, model, fields] of [
      [
        "PRAYER_CATEGORY",
        "prayerCategory",
        { name: randomUUID(), slug: randomUUID() },
      ],
      ["PRAYER_TEXT", "prayerText", { categoryId: parent.id, body: "Пример" }],
      ["LIBRARY_BOOK", "libraryBook", { documentAssetId: asset.id }],
      [
        "LEGAL_DOCUMENT",
        "legalDocument",
        {
          code: "test" + randomUUID(),
          version: "v1",
          body: "Пример",
          effectiveAt: new Date(),
        },
      ],
      [
        "PAGE",
        "page",
        {
          domainId: domain.id,
          pageTypeId: type.id,
          slug: randomUUID(),
          title: "Пример",
        },
      ],
    ])
      await t.test(entity, async () => {
        const { id } = await db[model].create({
          data: { ...data, ...fields, status: "IN_REVIEW" },
        });
        const decide = (action) =>
          transitionEntity(entity, id, action, "Решение", actor);
        const count = await db.outboxEvent.count();
        const [published, rejected] = await race(
          model,
          id,
          () => decide("publish"),
          () => decide("reject"),
        );
        assert.ifError(published.error);
        assert.equal(rejected.error?.code, "WORKFLOW_TRANSITION_INVALID");
        assert.equal(
          await db.workflowEvent.count({
            where: { entityType: entity, entityId: id },
          }),
          1,
        );
        assert.equal(await db.outboxEvent.count(), count + 1);
        assert.equal(
          (await db[model].findUniqueOrThrow({ where: { id } })).status,
          "PUBLISHED",
        );
      });
  },
);

test("submit and delete cannot both succeed", { skip: !enabled }, async () => {
  const { id } = await category();
  const [submitted, deleted] = await race(
    "prayerCategory",
    id,
    () => transitionEntity("PRAYER_CATEGORY", id, "submit", null, actor),
    () => deletePrayerCategory(id, actor),
  );
  assert.ifError(submitted.error);
  assert.equal(deleted.error?.code, "DELETE_STATE_INVALID");
  assert.equal(
    (await db.prayerCategory.findUniqueOrThrow({ where: { id } })).status,
    "IN_REVIEW",
  );
});

test(
  "concurrent publication leaves one current version per legal code",
  { skip: !enabled },
  async () => {
    const code = "law" + randomUUID();
    const versions = await Promise.all(
      ["v1", "v2"].map((version) =>
        db.legalDocument.create({
          data: {
            code,
            version,
            name: randomUUID(),
            body: "Пример",
            effectiveAt: new Date(),
            status: "IN_REVIEW",
            createdByUserId: actor.userId,
          },
        }),
      ),
    );
    await Promise.all(
      versions.map(({ id }) =>
        transitionEntity("LEGAL_DOCUMENT", id, "publish", null, actor),
      ),
    );
    const rows = await db.legalDocument.findMany({ where: { code } });
    assert.deepEqual(rows.map((row) => row.status).sort(), [
      "ARCHIVED",
      "PUBLISHED",
    ]);
  },
);

test(
  "delete first prevents a second workflow event from submit",
  { skip: !enabled },
  async () => {
    const { id } = await category();
    const [deleted, submitted] = await race(
      "prayerCategory",
      id,
      () => deletePrayerCategory(id, actor),
      () => transitionEntity("PRAYER_CATEGORY", id, "submit", null, actor),
    );
    assert.ifError(deleted.error);
    assert.equal(submitted.error?.code, "CONTENT_NOT_FOUND");
    assert.equal(await db.prayerCategory.findUnique({ where: { id } }), null);
    const events = await db.workflowEvent.findMany({
      where: { entityType: "PRAYER_CATEGORY", entityId: id },
    });
    assert.equal(events.length, 1);
    assert.equal(events[0].fromStatus, "DRAFT");
  },
);

test(
  "reversed bulk submissions lock the same rows in the same order",
  { skip: !enabled },
  async () => {
    const parent = await category();
    const ids = [];
    for (let i = 0; i < 2; i++) {
      const row = await db.prayerText.create({
        data: {
          categoryId: parent.id,
          name: randomUUID(),
          body: "Текст",
          createdByUserId: actor.userId,
        },
      });
      ids.push(row.id);
    }
    const submit = (batch) =>
      transitionEntities("PRAYER_TEXT", batch, "submit", null, actor);
    const [first, second] = await race(
      "prayerText",
      ids[0],
      () => submit([ids[1], ids[0], ids[1]]),
      () => submit(ids),
    );
    assert.ifError(first.error);
    assert.deepEqual(
      first.value.map((row) => row.id),
      [...ids].reverse(),
    );
    assert.equal(second.error?.code, "WORKFLOW_TRANSITION_INVALID");
    assert.equal(
      await db.workflowEvent.count({
        where: { entityType: "PRAYER_TEXT", entityId: { in: ids } },
      }),
      2,
    );
  },
);

for (const lateFailure of [true, false])
  test(
    `an expired publisher cannot overwrite notification delivery (late failure: ${lateFailure})`,
    { skip: !enabled },
    async (t) => {
      const notify = require("../src/integrations/notification-client");
      const outbox = require("../src/services/outbox-service");
      const gate = Promise.withResolvers(),
        started = Promise.withResolvers();
      const row = await outbox.record(db, "notification.delivery", {
        correlationId: randomUUID(),
      });
      // Make the first claim deterministic even if PostgreSQL has sub-ms precision.
      await db.outboxEvent.update({
        where: { id: row.id },
        data: { availableAt: new Date(0) },
      });
      const sent = [];
      t.mock.method(notify, "deliver", async (_, id) => {
        sent.push(id);
        if (sent.length === 1) {
          started.resolve();
          await gate.promise;
          if (lateFailure) throw Error("late error");
        } else if (!lateFailure) throw Error("current failure");
        return true;
      });
      const first = outbox.publishPending({ id: row.id });
      await Promise.race([started.promise, first]);
      await db.outboxEvent.update({
        where: { id: row.id },
        data: { availableAt: new Date(0) },
      });
      try {
        await outbox.publishPending({ id: row.id });
      } finally {
        gate.resolve();
      }
      await first;
      assert.deepEqual(sent, [row.eventId, row.eventId]);
      const result = await db.outboxEvent.findUniqueOrThrow({
        where: { id: row.id },
      });
      assert.equal(result.status, lateFailure ? "COMPLETED" : "PENDING");
      assert.equal(result.attempts, 2);
    },
  );

test(
  "a whole catalog plan resumes at the committed batch and preserves destination overrides",
  { skip: !enabled },
  async (t) => {
    const {
      importFile,
    } = require("../src/services/prayer-file-import-service");
    const dest = await category();
    const prayers = Array.from({ length: 201 }, (_, i) => ({
      name: "Молитва " + i,
      body: "Текст",
      sortOrder: i,
    }));
    const plan = {
      planVersion: 1,
      sourceFilename: "catalog.json",
      rootCategoryId: String(dest.id),
      prayers: [{ name: "Верхняя", body: "Текст" }],
      groups: [
        { key: "0", parentId: String(dest.id), name: "Группа", prayers: [] },
        {
          key: "0.0",
          parentKey: "0",
          name: "Чтения",
          prayers: [
            ...prayers,
            { name: "  МОЛИТВА   1 ", body: "Другая" },
            { name: "", body: "Нет имени" },
          ],
        },
        { key: "0.1", parentId: null, name: randomUUID(), prayers: [] },
      ],
    };
    const run = () =>
      importFile(
        Buffer.from(JSON.stringify(plan)),
        { declaredMime: "application/json" },
        actor,
      );
    const transaction = repo.transaction;
    let attempt = 0;
    const mock = t.mock.method(repo, "transaction", async (work, options) =>
      transaction(async (tx) => {
        const value = await work(tx);
        if (++attempt === 2) throw new Error("interrupt second transaction");
        return value;
      }, options),
    );
    const partial = await run();
    assert.equal(partial.partial, true);
    assert.equal(partial.processed, 200);
    assert.equal(
      await db.prayerText.count({
        where: { importRunId: partial.importRunId },
      }),
      200,
    );
    mock.mock.restore();
    const completed = await run();
    assert.equal(completed.importRunId, partial.importRunId);
    assert.equal(completed.created, 202);
    assert.equal(completed.skipped, 1);
    assert.equal(completed.rejected, 1);
    assert.equal(completed.report.at(-1).index, 203);
    assert.equal(completed.partial, false);
    assert.equal((await run()).replay, true);
    assert.equal(
      await db.prayerText.count({
        where: { importRunId: partial.importRunId },
      }),
      202,
    );
    for (const [key, parent] of [
      ["0", dest.id],
      ["0.0", BigInt(completed.bindings[0])],
      ["0.1", null],
    ]) {
      assert.equal(
        (
          await db.prayerCategory.findUniqueOrThrow({
            where: { id: BigInt(completed.bindings[key]) },
          })
        ).parentId,
        parent,
      );
    }
  },
);

test(
  "flat import rolls back the first write and never reports it as committed",
  { skip: !enabled },
  async (t) => {
    const { importPrayers } = require("../src/services/prayer-catalog-service");
    const dest = await category();
    const sourceKey = randomUUID();
    const create = repo.create;
    let writes = 0;
    t.mock.method(repo, "create", async (model, args, tx) => {
      const row = await create(model, args, tx);
      if (model === "prayerText") {
        assert.ok(tx && tx !== db);
        writes++;
        throw new Error("interrupted after write");
      }
      return row;
    });
    const sample = require("./catalog-example.json");
    await assert.rejects(
      importPrayers(
        { categoryId: String(dest.id), sourceKey, items: sample.items },
        actor,
        randomUUID(),
      ),
      /interrupted after write/,
    );
    assert.equal(writes, 1);
    assert.equal(
      await db.prayerText.count({ where: { categoryId: dest.id } }),
      0,
    );
    const run = await db.prayerImportRun.findFirstOrThrow({
      where: { sourceKey },
    });
    assert.equal(run.status, "FAILED");
    assert.equal(run.summary.created, 0);
    assert.ok(run.report.every((row) => row.action === "rejected"));
  },
);

test(
  "transition and delete refuse missing clients, the global client and stale versions",
  { skip: !enabled },
  async () => {
    const row = await category();
    for (const tx of [undefined, db]) {
      await assert.rejects(
        repo.deleteVersion(tx, "prayerCategory", row),
        /transaction client/,
      );
      await assert.rejects(
        repo.transition(tx, "prayerCategory", row, { status: "IN_REVIEW" }),
        /transaction client/,
      );
    }
    const stale = { ...row, updatedAt: new Date(0) };
    for (const change of [
      (tx) => repo.deleteVersion(tx, "prayerCategory", stale),
      (tx) =>
        repo.transition(tx, "prayerCategory", stale, { status: "IN_REVIEW" }),
    ])
      await assert.rejects(repo.transaction(change), {
        code: "CONTENT_VERSION_CONFLICT",
      });
    assert.equal(
      (await db.prayerCategory.findUniqueOrThrow({ where: { id: row.id } }))
        .status,
      row.status,
    );
  },
);

test(
  "preview and apply resolve repeated source keys to the same newly created row",
  { skip: !enabled },
  async () => {
    const { importPrayers } = require("../src/services/prayer-catalog-service");
    const dest = await category();
    const input = {
      categoryId: String(dest.id),
      sourceKey: randomUUID(),
      mode: "upsert",
      items: [
        { name: "Первая", body: "Начало", sourceItemId: "a" },
        { name: "Вторая", body: "Изменено", sourceItemId: "a" },
        { name: "Первая", body: "Ещё одна", sourceItemId: "b" },
      ],
    };
    const preview = await importPrayers(
      { ...input, dryRun: true },
      actor,
      randomUUID(),
    );
    const saved = await importPrayers(input, actor, randomUUID());
    for (const result of [preview, saved]) {
      assert.deepEqual(
        result.report.map((row) => row.action),
        ["created", "updated", "created"],
      );
      assert.equal(result.created, 2);
      assert.equal(result.updated, 1);
    }
    assert.equal(saved.report[0].prayerId, saved.report[1].prayerId);
    assert.notEqual(saved.report[0].prayerId, saved.report[2].prayerId);
    assert.equal(
      await db.prayerText.count({ where: { categoryId: dest.id } }),
      2,
    );
  },
);
