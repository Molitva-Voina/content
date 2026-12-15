const repo = require("../repositories/content-repository");
const { errors } = require("../errors/app-error");
const { hash } = require("../utils/content");
const { id, string, only } = require("../utils/validation");
const { categoryInput } = require("./prayer-catalog-service");
const {
  normalizeImportRow,
  normalizeImportName,
  comparisonKey,
} = require("./prayer-import-plan");

const batchSize = 200;
const invalid = (message) => errors.badRequest("PRAYER_PLAN_INVALID", message);

function normalizePlan(plan) {
  only(plan, [
    "planVersion",
    "sourceFilename",
    "groups",
    "rootCategoryId",
    "prayers",
  ]);
  if (!Array.isArray(plan.groups) || !Array.isArray(plan.prayers))
    throw invalid("Ожидаются группы и молитвы");
  const groups = [];
  const prayers = [];
  const append = (key, items) => {
    if (!Array.isArray(items)) throw invalid("Проверьте список молитв");
    for (const item of items) {
      const index = prayers.length;
      try {
        if (!item || typeof item !== "object")
          throw invalid("Проверьте строку");
        only(
          item,
          ["name", "body", "bodyHtml", "sortOrder", "categoryId"],
          `items[${index}]`,
        );
        const data = normalizeImportRow(item, index, item.categoryId);
        prayers.push({ key, index, data });
      } catch (error) {
        if (error.statusCode !== 400 && error.statusCode !== 422) throw error;
        prayers.push({ key, index, reason: error.message });
      }
    }
  };
  if (plan.prayers.length) append("root", plan.prayers);
  const root = plan.prayers.length
    ? id(plan.rootCategoryId, "rootCategoryId")
    : null;
  const keys = new Set();
  for (const group of plan.groups) {
    const {
      key,
      parentKey,
      parentId,
      prayers: items,
      name,
      description,
      sortOrder,
    } = group;
    if (
      typeof key !== "string" ||
      !/^\d+(?:\.\d+)*$/.test(key) ||
      key.length > 100 ||
      keys.has(key) ||
      (parentKey != null && (!keys.has(parentKey) || parentId != null))
    )
      throw invalid("Проверьте привязки категорий");
    keys.add(key);
    const data = categoryInput({
      name,
      parentId: parentId ?? null,
      description: description || null,
      slug: "category",
      sortOrder,
    });
    data.name = normalizeImportName(data.name);
    groups.push({ key, parentKey, data });
    append(key, items);
  }
  if (!prayers.length || prayers.length + groups.length > 2000)
    throw invalid("План должен содержать молитвы и не более 2000 элементов");
  return { groups, prayers, root };
}

async function resolveCategories(tx, plan, actor, runId) {
  const known = await tx.prayerCategory.findMany({
    select: { id: true, parentId: true, name: true, slug: true },
  });
  const existing = new Set(known.map((row) => row.id));
  const slugs = new Set(known.map((row) => row.slug));
  const bindings = new Map();
  let categoriesCreated = 0;
  if (plan.root) {
    if (!existing.has(plan.root))
      throw invalid("Категория назначения не найдена");
    bindings.set("root", String(plan.root));
  }
  for (const { key, parentKey, data } of plan.groups) {
    const parentId =
      parentKey != null ? BigInt(bindings.get(parentKey)) : data.parentId;
    if (parentId != null && !existing.has(parentId))
      throw invalid("Родительская категория не найдена");
    const name = comparisonKey(data.name);
    const matches = known.filter(
      (row) => row.parentId === parentId && comparisonKey(row.name) === name,
    );
    if (matches.length > 1)
      throw invalid("Несколько подходящих категорий «" + data.name + "»");
    let row = matches[0];
    if (!row) {
      const base = "import-" + hash(String(parentId) + "/" + name).slice(0, 20);
      let slug = base;
      for (let n = 2; slugs.has(slug); n++) slug = base + "-" + n;
      row = await tx.prayerCategory.create({
        data: { ...data, parentId, slug, createdByUserId: actor.userId },
      });
      await tx.workflowEvent.create({
        data: {
          entityType: "PRAYER_CATEGORY",
          entityId: row.id,
          action: "CREATED",
          toStatus: "DRAFT",
          actorUserId: actor.userId,
          metadata: { importRunId: runId },
        },
      });
      slugs.add(slug);
      existing.add(row.id);
      known.push(row);
      categoriesCreated++;
    }
    bindings.set(key, String(row.id));
  }
  return { bindings: Object.fromEntries(bindings), categoriesCreated };
}

async function applyBatch(tx, plan, run, actor) {
  const report = run.report;
  const summary = run.summary;
  if (!summary.bindings)
    Object.assign(summary, await resolveCategories(tx, plan, actor, run.id));
  const rows = plan.prayers.slice(report.length, report.length + batchSize);
  const ids = [
    ...new Set(rows.map((item) => BigInt(summary.bindings[item.key]))),
  ];
  const known = await tx.prayerText.findMany({
    where: { categoryId: { in: ids } },
    select: { name: true, categoryId: true },
  });
  const keyOf = (row) => String(row.categoryId) + "/" + comparisonKey(row.name);
  const names = new Set(known.map(keyOf));
  const inserts = [];
  for (const { index, key, data, reason } of rows) {
    if (reason) {
      report.push({ index, action: "rejected", reason });
      summary.rejected++;
      continue;
    }
    const categoryId = BigInt(summary.bindings[key]);
    const normalizedKey = keyOf({ ...data, categoryId });
    if (names.has(normalizedKey)) {
      report.push({
        index,
        action: "skipped",
        reason: "Молитва уже существует",
      });
      summary.skipped++;
      continue;
    }
    names.add(normalizedKey);
    inserts.push({
      ...data,
      categoryId,
      createdByUserId: actor.userId,
      importRunId: run.id,
      importSourceKey: run.sourceKey,
      importSourceItemId: String(index),
      importNormalizedKey: normalizedKey,
    });
    report.push({ index, action: "created" });
    summary.created++;
  }
  if (inserts.length) {
    const created = await tx.prayerText.createManyAndReturn({
      data: inserts,
      select: { id: true, importSourceItemId: true },
    });
    await tx.workflowEvent.createMany({
      data: created.map((row) => ({
        entityType: "PRAYER_TEXT",
        entityId: row.id,
        action: "CREATED",
        toStatus: "DRAFT",
        actorUserId: actor.userId,
        metadata: { importRunId: run.id, sourceItemId: row.importSourceItemId },
      })),
    });
  }
  const done = report.length === plan.prayers.length;
  return tx.prayerImportRun.update({
    where: { id: run.id },
    data: {
      report,
      summary,
      status: done ? "COMPLETED" : "RUNNING",
      completedAt: done ? new Date() : null,
    },
  });
}

const result = (run, replay = false) => ({
  importRunId: run.id,
  replay,
  ...run.summary,
  report: run.report,
  partial: run.status !== "COMPLETED",
  processed: run.report.length,
});

async function importPlan(input, metadata, actor) {
  if (
    metadata.dryRun ||
    (metadata.mode && metadata.mode !== "create") ||
    (metadata.publicationPolicy && metadata.publicationPolicy !== "DRAFT")
  )
    throw invalid("План поддерживает только создание черновиков");
  const plan = normalizePlan(input);
  const requestHash = hash({ plan: input, version: 1 });
  const idempotencyKeyHash = hash(
    "plan:" + (metadata.idempotencyKey ?? requestHash),
  );
  const sourceFilename = string(metadata.sourceFilename, "sourceFilename", {
    max: 255,
  });
  let previous;
  for (;;) {
    try {
      const outcome = await repo.transaction(
        async (tx) => {
          // Serialize catalog imports, including the first check for equivalent siblings.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('content.prayer-plan'))`;
          let run = await tx.prayerImportRun.findUnique({
            where: { idempotencyKeyHash },
          });
          if (run && run.requestHash !== requestHash)
            throw errors.conflict(
              "IDEMPOTENCY_CONFLICT",
              "Ключ занят другим планом",
            );
          if (run?.status === "COMPLETED") return result(run, true);
          if (!run)
            run = await tx.prayerImportRun.create({
              data: {
                sourceKey: "plan:" + idempotencyKeyHash,
                sourceFilename,
                sourceChecksum: metadata.sourceChecksum,
                idempotencyKeyHash,
                requestHash,
                importerVersion: "plan-1",
                mode: "create",
                status: "RUNNING",
                createdByUserId: actor.userId,
                summary: {
                  created: 0,
                  updated: 0,
                  rejected: 0,
                  skipped: 0,
                  total: plan.prayers.length,
                },
              },
            });
          return result(await applyBatch(tx, plan, run, actor));
        },
        { timeout: 30000 },
      );
      if (!outcome.partial) return outcome;
      previous = outcome;
    } catch (error) {
      if (!previous || error.statusCode) throw error;
      return previous;
    }
  }
}

module.exports = { importPlan };
