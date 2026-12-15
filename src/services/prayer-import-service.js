const repo = require("../repositories/content-repository");
const { errors } = require("../errors/app-error");
const { writeWorkflowEvent } = require("./workflow-service");
const { string } = require("../utils/validation");
const { hash } = require("../utils/content");
const {
  normalizeRequest,
  comparisonKey,
  buildPlan,
} = require("./prayer-import-plan");
function replayImportRun(run) {
  if (run.status === "RUNNING") {
    const error = errors.conflict(
      "PRAYER_IMPORT_IN_PROGRESS",
      "Импорт с этим ключом уже выполняется",
    );
    error.details = [{ importRunId: run.id }];
    throw error;
  }
  if (run.status === "FAILED") {
    const error = errors.conflict(
      "PRAYER_IMPORT_PREVIOUSLY_FAILED",
      "Предыдущий запуск с этим ключом завершился ошибкой",
    );
    error.details = [{ importRunId: run.id, failure: run.failure ?? null }];
    throw error;
  }
  return {
    importRunId: run.id,
    replay: true,
    dryRun: run.dryRun,
    sourceKey: run.sourceKey,
    ...run.summary,
    report: run.report,
  };
}

async function prayerCategoryPath(category, client) {
  const names = [category.name];
  let parentId = category.parentId;
  const visited = new Set([category.id.toString()]);
  while (parentId) {
    if (visited.has(parentId.toString()))
      throw errors.conflict(
        "PRAYER_CATEGORY_CYCLE",
        "В дереве категорий обнаружен цикл",
      );
    visited.add(parentId.toString());
    const parent = await repo.findUnique(
      "prayerCategory",
      {
        where: { id: parentId },
        select: { id: true, parentId: true, name: true },
      },
      client,
    );
    if (!parent)
      throw errors.conflict(
        "PRAYER_CATEGORY_PARENT_MISSING",
        "Родительская категория не найдена",
      );
    names.unshift(parent.name);
    parentId = parent.parentId;
  }
  return names.join("/");
}

async function categoryPathForImport(categoryId, tx) {
  const category = await repo.findUnique(
    "prayerCategory",
    {
      where: { id: categoryId },
    },
    tx,
  );
  if (!category)
    throw errors.notFound("PRAYER_CATEGORY_NOT_FOUND", "Категория не найдена");

  if (comparisonKey(category.name) === comparisonKey("Тестовая категория"))
    throw errors.conflict(
      "PRAYER_TEST_CATEGORY_FORBIDDEN",
      "Служебная тестовая категория исключена из production-каталога",
    );

  return prayerCategoryPath(category, tx);
}

async function applyRow(
  tx,
  { sourceKey, publicationPolicy, sourceFilename, sourceKind },
  run,
  actor,
  item,
  existing,
) {
  const publication =
    publicationPolicy === "PUBLISHED"
      ? {
          status: "PUBLISHED",
          publishedAt: new Date(),
          publishedByUserId: actor.userId,
        }
      : { status: "DRAFT" };
  const common = {
    ...item.data,
    ...publication,
    importSourceKey: sourceKey,
    importSourceItemId: item.sourceItemId ?? null,
    importNormalizedKey: item.normalizedKey,
    importRunId: run.id,
  };
  const prayer = existing
    ? await repo.update(
        "prayerText",
        {
          where: { id: existing.id },
          data: { ...common, updatedByUserId: actor.userId },
          include: { category: true },
        },
        tx,
      )
    : await repo.create(
        "prayerText",
        {
          data: { ...common, createdByUserId: actor.userId },
          include: { category: true },
        },
        tx,
      );
  const action = existing ? "UPDATED" : "CREATED";
  await writeWorkflowEvent(tx, {
    entityType: "PRAYER_TEXT",
    entityId: prayer.id,
    action,
    fromStatus: existing?.status ?? null,
    toStatus: prayer.status,
    actorUserId: actor.userId,
    comment: sourceFilename
      ? `Импортировано из ${sourceKind.toUpperCase()}: ${sourceFilename}`
      : `Импортировано из ${sourceKind.toUpperCase()}`,
    metadata: {
      importRunId: run.id,
      source: sourceKind,
      sourceKey,
      sourceItemId: item.sourceItemId ?? null,
      sourceFilename: sourceFilename ?? null,
    },
  });
  return prayer;
}

async function processPlan(tx, options, run, actor, categoryPath) {
  const { categoryId, sourceKey, dryRun } = options;
  if ((await categoryPathForImport(categoryId, tx)) !== categoryPath)
    throw errors.conflict(
      "CONTENT_VERSION_CONFLICT",
      "Путь категории изменён во время импорта",
    );
  const rows = await repo.findMany(
    "prayerText",
    {
      where: {
        OR: [{ categoryId }, { importSourceKey: sourceKey }],
      },
    },
    tx,
  );
  const { operations, summary } = buildPlan(options, rows);
  const report = [...options.report];
  const applied = new Map();
  for (const { action, item, existing } of operations) {
    const previous =
      existing?.index === undefined ? existing : applied.get(existing.index);
    const skipped = action === "skipped";
    let prayerId = existing?.id ?? previous?.id;
    if (!skipped && !dryRun) {
      const saved = await applyRow(tx, options, run, actor, item, previous);
      applied.set(item.index, saved);
      prayerId = saved.id;
    }
    report.push({
      index: item.index,
      sourceItemId: item.sourceItemId ?? null,
      action,
      reason: skipped
        ? "Молитва уже существует"
        : dryRun
          ? "Предварительная проверка"
          : null,
      ...(skipped ? { code: "DUPLICATE" } : {}),
      prayerId: prayerId?.toString() ?? null,
    });
  }
  report.sort((a, b) => a.index - b.index);
  await repo.update(
    "prayerImportRun",
    {
      where: { id: run.id },
      data: {
        status: "COMPLETED",
        summary,
        report,
        completedAt: new Date(),
      },
    },
    tx,
  );
  return {
    importRunId: run.id,
    replay: false,
    dryRun,
    sourceKey,
    ...summary,
    report,
  };
}

async function importPrayers(input, actor, idempotencyKey) {
  const options = normalizeRequest(input);
  const {
    categoryId,
    sourceFilename,
    sourceKey,
    sourceChecksum,
    mode,
    publicationPolicy,
    dryRun,
    normalized,
    report,
  } = options;
  const categoryPath = await categoryPathForImport(categoryId);
  for (const item of normalized) {
    item.normalizedKey = `${comparisonKey(categoryPath)}/${comparisonKey(item.data.name)}`;
  }
  const requestHash = hash({
    categoryId: categoryId.toString(),
    sourceKey,
    sourceChecksum: sourceChecksum ?? null,
    mode,
    publicationPolicy,
    dryRun,
    items: normalized.map((item) => ({
      sourceItemId: item.sourceItemId ?? null,
      normalizedKey: item.normalizedKey,
      data: { ...item.data, categoryId: item.data.categoryId.toString() },
    })),
    rejected: report,
  });
  const clientRunKey = string(
    idempotencyKey ?? input.importRunId ?? `${sourceKey}:${requestHash}`,
    "Idempotency-Key",
    { required: true, max: 200 },
  );
  const idempotencyKeyHash = hash(clientRunKey);
  const existingRun = await repo.findUnique("prayerImportRun", {
    where: { idempotencyKeyHash },
  });
  if (existingRun) {
    if (existingRun.requestHash !== requestHash)
      throw errors.conflict(
        "IDEMPOTENCY_KEY_REUSED",
        "Ключ импорта уже использован для другого содержимого",
      );
    return replayImportRun(existingRun);
  }

  let run;
  try {
    run = await repo.create("prayerImportRun", {
      data: {
        sourceKey,
        sourceFilename: sourceFilename ?? null,
        sourceChecksum: sourceChecksum?.toLowerCase() ?? null,
        idempotencyKeyHash,
        requestHash,
        mode,
        publicationPolicy,
        dryRun,
        status: "RUNNING",
        createdByUserId: actor.userId,
      },
    });
  } catch (error) {
    if (error?.code !== "P2002") throw error;
    const concurrent = await repo.findUnique("prayerImportRun", {
      where: { idempotencyKeyHash },
    });
    if (!concurrent || concurrent.requestHash !== requestHash) throw error;
    return replayImportRun(concurrent);
  }

  try {
    return await repo.transaction(
      (tx) => processPlan(tx, options, run, actor, categoryPath),
      { isolationLevel: "Serializable" },
    );
  } catch (error) {
    const failure = {
      code: error?.code ?? "PRAYER_IMPORT_FAILED",
      message: String(
        error?.message ?? "Импорт молитв завершился ошибкой",
      ).slice(0, 1000),
      failedAt: new Date().toISOString(),
    };
    try {
      await repo.update("prayerImportRun", {
        where: { id: run.id },
        data: {
          status: "FAILED",
          failure,
          summary: {
            created: 0,
            updated: 0,
            skipped: 0,
            rejected: report.filter((item) => item.action === "rejected")
              .length,
            total: input.items.length,
          },
          report: report.sort((left, right) => left.index - right.index),
          completedAt: new Date(),
        },
      });
    } catch {
      // The original import error remains authoritative; readiness/alerts catch journal write failures.
    }
    error.importRunId = run.id;
    throw error;
  }
}

module.exports = { importPrayers };
