const {
  tagFilter,
  validateTagIds,
  requireStoredTags,
} = require("./catalog-tags");
const repo = require("../repositories/content-repository");
const { errors } = require("../errors/app-error");
const {
  auditedCreate,
  versionedUpdate,
  deleteDraft,
} = require("./crud-service");
const { writeWorkflowEvent } = require("./workflow-service");
const { string, integer, only, id } = require("../utils/validation");
const { sanitizeRichTextHtml, hash } = require("../utils/content");
const { searchContains } = require("../utils/query");

const statuses = ["DRAFT", "IN_REVIEW", "REJECTED", "PUBLISHED", "ARCHIVED"];
const publicCategoryFields = {
  id: true,
  parentId: true,
  name: true,
  slug: true,
  description: true,
  sortOrder: true,
  publishedAt: true,
  updatedAt: true,
};
const publicPrayerFields = {
  tagIds: true,
  id: true,
  name: true,
  body: true,
  bodyHtml: true,
  sortOrder: true,
  publishedAt: true,
  updatedAt: true,
};
const productionCategoryWhere = {
  status: "PUBLISHED",
  NOT: { name: { equals: "Тестовая категория", mode: "insensitive" } },
};

const categoryInput = (input, patch = false) => {
  only(input, [
    "parentId",
    "name",
    "slug",
    "description",
    "sortOrder",
    ...(patch ? ["expectedUpdatedAt"] : []),
  ]);
  return {
    parentId:
      input.parentId === null
        ? null
        : input.parentId === undefined
          ? undefined
          : id(input.parentId, "parentId"),
    name: string(input.name, "name", { required: !patch, max: 150 }),
    slug: string(input.slug, "slug", {
      required: !patch,
      max: 160,
      pattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    }),
    description: string(input.description, "description", {
      max: 10000,
      nullable: true,
    }),
    sortOrder: integer(input.sortOrder, "sortOrder", { min: 0 }),
  };
};
const prayerInput = (input, patch = false) => {
  only(input, [
    "tagIds",
    "categoryId",
    "name",
    "body",
    "bodyHtml",
    "sortOrder",
    ...(patch ? ["expectedUpdatedAt"] : []),
  ]);
  return {
    tagIds: input.tagIds,
    categoryId:
      input.categoryId === undefined
        ? undefined
        : id(input.categoryId, "categoryId"),
    name: string(input.name, "name", { required: !patch, max: 200 }),
    body: string(input.body, "body", { required: !patch, max: 200000 }),
    bodyHtml:
      input.bodyHtml === undefined
        ? undefined
        : sanitizeRichTextHtml(
            string(input.bodyHtml, "bodyHtml", {
              required: !patch,
              max: 500000,
              trim: false,
              nullable: true,
            }),
          ),
    sortOrder: integer(input.sortOrder, "sortOrder", { min: 0 }),
  };
};
const clean = (data) =>
  Object.fromEntries(
    Object.entries(data).filter(([, value]) => value !== undefined),
  );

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

const normalizeImportName = (value) =>
  String(value)
    .normalize("NFKC")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const comparisonKey = (value) =>
  normalizeImportName(value).toLocaleLowerCase("ru-RU").replace(/ё/g, "е");

const normalizeImportBody = (value) =>
  String(value)
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map((line) => line.replace(/[\t ]+$/g, ""))
    .join("\n")
    .trim();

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

async function listPublishedCategories() {
  const categories = await repo.findMany("prayerCategory", {
    where: productionCategoryWhere,
    orderBy: [{ parentId: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
    select: {
      ...publicCategoryFields,
      _count: {
        select: {
          prayerTexts: { where: { status: "PUBLISHED" } },
          children: { where: { status: "PUBLISHED" } },
        },
      },
    },
  });
  return categories.map(({ _count, ...category }) => ({
    ...category,
    prayersCount: _count.prayerTexts,
    childrenCount: _count.children,
  }));
}

async function getPublishedCategoryBySlug(slug) {
  const result = await repo.findFirst("prayerCategory", {
    where: { slug, ...productionCategoryWhere },
    select: publicCategoryFields,
  });
  if (!result)
    throw errors.notFound("PRAYER_CATEGORY_NOT_FOUND", "Категория не найдена");
  return result;
}

async function listPublishedPrayersByCategory(slug, pagination) {
  const category = await getPublishedCategoryBySlug(slug);
  const where = { categoryId: category.id, status: "PUBLISHED" };
  const [items, total] = await Promise.all([
    repo.findMany("prayerText", {
      where,
      select: publicPrayerFields,
      skip: pagination.skip,
      take: pagination.limit,
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    }),
    repo.count("prayerText", { where }),
  ]);
  return { category, items, total };
}

async function getPublishedPrayer(prayerId) {
  const result = await repo.findFirst("prayerText", {
    where: {
      id: prayerId,
      status: "PUBLISHED",
      category: productionCategoryWhere,
    },
    select: {
      ...publicPrayerFields,
      category: { select: publicCategoryFields },
    },
  });
  if (!result) throw errors.notFound("PRAYER_NOT_FOUND", "Молитва не найдена");
  return result;
}

async function listPublishedPrayerOptions(pagination) {
  const where = { status: "PUBLISHED", category: productionCategoryWhere };
  const [items, total] = await Promise.all([
    repo.findMany("prayerText", {
      where,
      select: { id: true, name: true, categoryId: true },
      skip: pagination.skip,
      take: pagination.limit,
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
    repo.count("prayerText", { where }),
  ]);
  return { items, total };
}

async function searchPublishedPrayers(q, pagination, tagId) {
  const query = string(q, "q", { required: tagId === undefined, min: 2, max: 200 });
  const where = {
    status: "PUBLISHED",
    category: productionCategoryWhere,
    ...tagFilter(tagId),
  };
  if (query) {
    const contains = searchContains(query);
    where.OR = [{ name: contains }, { body: contains }];
  }
  const [items, total] = await Promise.all([
    repo.findMany("prayerText", {
      where,
      select: {
        ...publicPrayerFields,
        category: { select: publicCategoryFields },
      },
      skip: pagination.skip,
      take: pagination.limit,
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }, { id: "asc" }],
    }),
    repo.count("prayerText", { where }),
  ]);
  return { items, total };
}

async function listAdminCategories(filters, pagination) {
  const where = {};
  if (filters.status) {
    const status = filters.status.toUpperCase();
    if (!statuses.includes(status))
      throw errors.badRequest("STATUS_INVALID", "Некорректный status");
    where.status = status;
  }
  if (filters.q)
    where.OR = [
      { name: { contains: filters.q, mode: "insensitive" } },
      { slug: { contains: filters.q, mode: "insensitive" } },
    ];
  const [items, total] = await Promise.all([
    repo.findMany("prayerCategory", {
      where,
      skip: pagination.skip,
      take: pagination.limit,
      orderBy: { [pagination.sort]: pagination.order },
      include: { _count: { select: { prayerTexts: true, children: true } } },
    }),
    repo.count("prayerCategory", { where }),
  ]);
  return { items, total };
}

async function getAdminCategory(categoryId) {
  const item = await repo.findUnique("prayerCategory", {
    where: { id: categoryId },
    include: { _count: { select: { prayerTexts: true, children: true } } },
  });
  if (!item)
    throw errors.notFound("PRAYER_CATEGORY_NOT_FOUND", "Категория не найдена");
  return item;
}

async function assertCategoryParent(
  parentId,
  categoryId = null,
  requirePublished = false,
) {
  if (parentId === null || parentId === undefined) return null;
  if (categoryId !== null && parentId === categoryId)
    throw errors.conflict(
      "PRAYER_CATEGORY_CYCLE",
      "Категория не может быть родителем самой себе",
    );

  const visited = new Set();
  let current = await repo.findUnique("prayerCategory", {
    where: { id: parentId },
  });
  if (!current)
    throw errors.notFound(
      "PRAYER_CATEGORY_PARENT_NOT_FOUND",
      "Родительская категория не найдена",
    );
  if (requirePublished && current.status !== "PUBLISHED")
    throw errors.conflict(
      "PRAYER_CATEGORY_PARENT_NOT_PUBLISHED",
      "Сначала опубликуйте родительскую категорию",
    );

  while (current) {
    const currentId = current.id.toString();
    if (
      visited.has(currentId) ||
      (categoryId !== null && current.id === categoryId)
    )
      throw errors.conflict(
        "PRAYER_CATEGORY_CYCLE",
        "Категория не может быть перемещена внутрь собственной ветки",
      );
    visited.add(currentId);
    if (current.parentId === null) break;
    current = await repo.findUnique("prayerCategory", {
      where: { id: current.parentId },
    });
  }
  return parentId;
}

async function createPrayerCategory(input, actor) {
  const data = clean(categoryInput(input));
  await assertCategoryParent(data.parentId);
  return auditedCreate(
    "prayerCategory",
    { ...data, createdByUserId: actor.userId },
    "PRAYER_CATEGORY",
    actor,
  );
}

async function updatePrayerCategory(categoryId, input, actor) {
  const data = clean(categoryInput(input, true));
  if (data.parentId !== undefined) {
    const current = await repo.findUnique("prayerCategory", {
      where: { id: categoryId },
    });
    if (!current)
      throw errors.notFound(
        "PRAYER_CATEGORY_NOT_FOUND",
        "Категория не найдена",
      );
    await assertCategoryParent(
      data.parentId,
      categoryId,
      current.status === "PUBLISHED",
    );
  }
  return versionedUpdate(
    "prayerCategory",
    categoryId,
    input.expectedUpdatedAt,
    { ...data, updatedByUserId: actor.userId },
    { entityType: "PRAYER_CATEGORY", actor },
  );
}

async function reorderPrayerCategories(items, actor) {
  if (!Array.isArray(items) || !items.length || items.length > 500)
    throw errors.badRequest(
      "REORDER_INVALID",
      "items должен быть непустым массивом",
    );
  const normalized = items.map((item) => ({
    id: id(item.id),
    sortOrder: integer(item.sortOrder, "sortOrder", { min: 0, required: true }),
  }));
  if (
    new Set(normalized.map((item) => item.id.toString())).size !==
    normalized.length
  )
    throw errors.badRequest("REORDER_DUPLICATE", "Повторяющиеся id");
  return repo.transaction(async (tx) => {
    const existing = await repo.findMany(
      "prayerCategory",
      { where: { id: { in: normalized.map((item) => item.id) } } },
      tx,
    );
    if (existing.length !== normalized.length)
      throw errors.notFound(
        "PRAYER_CATEGORY_NOT_FOUND",
        "Одна из категорий не найдена",
      );
    if (
      new Set(existing.map((item) => item.parentId?.toString() ?? "root"))
        .size !== 1
    )
      throw errors.conflict(
        "REORDER_PARENT_MISMATCH",
        "Переупорядочивать вместе можно только соседние категории",
      );
    for (const item of normalized) {
      const current = existing.find((entry) => entry.id === item.id);
      await repo.update(
        "prayerCategory",
        {
          where: { id: item.id },
          data: { sortOrder: item.sortOrder, updatedByUserId: actor.userId },
        },
        tx,
      );
      await writeWorkflowEvent(tx, {
        entityType: "PRAYER_CATEGORY",
        entityId: item.id,
        action: "UPDATED",
        fromStatus: current.status,
        toStatus: current.status,
        actorUserId: actor.userId,
        comment: null,
        metadata: { changedFields: ["sortOrder"] },
      });
    }
    return existing.length;
  });
}

async function deletePrayerCategory(categoryId, actor) {
  return deleteDraft("prayerCategory", categoryId, {
    entityType: "PRAYER_CATEGORY",
    actor,
    allowedStatuses: ["DRAFT", "ARCHIVED"],
    invalidStateMessage: "Удалить можно только черновик или архивную категорию",
    include: { _count: { select: { prayerTexts: true, children: true } } },
    assert: (current) => {
      if (current._count.prayerTexts)
        throw errors.conflict("CATEGORY_NOT_EMPTY", "В категории есть молитвы");
      if (current._count.children)
        throw errors.conflict(
          "CATEGORY_HAS_CHILDREN",
          "Сначала удалите или переместите дочерние категории",
        );
    },
  });
}

async function listAdminPrayers(filters, pagination) {
  const where = {};
  if (filters.status) {
    const status = filters.status.toUpperCase();
    if (!statuses.includes(status))
      throw errors.badRequest("STATUS_INVALID", "Некорректный status");
    where.status = status;
  }
  if (filters.categoryId)
    where.categoryId = id(filters.categoryId, "categoryId");
  if (filters.q)
    where.OR = [
      { name: { contains: filters.q, mode: "insensitive" } },
      { body: { contains: filters.q, mode: "insensitive" } },
    ];
  const [items, total] = await Promise.all([
    repo.findMany("prayerText", {
      where,
      include: { category: true },
      skip: pagination.skip,
      take: pagination.limit,
      orderBy: { [pagination.sort]: pagination.order },
    }),
    repo.count("prayerText", { where }),
  ]);
  return { items, total };
}

async function getAdminPrayer(prayerId) {
  const item = await repo.findUnique("prayerText", {
    where: { id: prayerId },
    include: { category: true },
  });
  if (!item) throw errors.notFound("PRAYER_NOT_FOUND", "Молитва не найдена");
  return item;
}

async function createPrayer(input, actor) {
  const data = clean(prayerInput(input));
  await validateTagIds(data.tagIds);
  const category = await repo.findUnique("prayerCategory", {
    where: { id: data.categoryId },
  });
  if (!category)
    throw errors.notFound("PRAYER_CATEGORY_NOT_FOUND", "Категория не найдена");
  return auditedCreate(
    "prayerText",
    { ...data, createdByUserId: actor.userId },
    "PRAYER_TEXT",
    actor,
    { category: true },
  );
}

async function importPrayers(input, actor, idempotencyKey) {
  only(input, [
    "tagIds",
    "categoryId",
    "items",
    "sourceFilename",
    "sourceKey",
    "sourceChecksum",
    "importRunId",
    "dryRun",
    "mode",
    "publicationPolicy",
  ]);
  const categoryId = id(input.categoryId, "categoryId");
  const sourceFilename = string(input.sourceFilename, "sourceFilename", {
    max: 255,
  });
  const sourceKey = string(
    input.sourceKey ??
      (sourceFilename ? `file:${sourceFilename}` : `category:${categoryId}`),
    "sourceKey",
    { required: true, max: 200 },
  );
  const sourceChecksum = string(input.sourceChecksum, "sourceChecksum", {
    max: 64,
    pattern: /^[a-f0-9]{64}$/i,
  });
  const mode = string(input.mode ?? "create", "mode", {
    required: true,
    max: 20,
    pattern: /^(create|upsert)$/,
  });
  const publicationPolicy = string(
    input.publicationPolicy ?? "DRAFT",
    "publicationPolicy",
    { required: true, max: 20, pattern: /^(DRAFT|PUBLISHED)$/ },
  );
  if (input.dryRun !== undefined && typeof input.dryRun !== "boolean")
    throw errors.badRequest("VALIDATION_FAILED", "dryRun должен быть boolean");
  const dryRun = input.dryRun === true;
  const sourceKind = sourceFilename?.toLowerCase().endsWith(".json")
    ? "json"
    : "docx";
  if (
    !Array.isArray(input.items) ||
    !input.items.length ||
    input.items.length > 200
  )
    throw errors.badRequest(
      "PRAYER_IMPORT_ITEMS_INVALID",
      "items должен содержать от 1 до 200 молитв",
    );

  const report = [];
  const normalized = [];
  input.items.forEach((item, index) => {
    try {
      only(
        item,
        ["name", "body", "bodyHtml", "sortOrder", "sourceItemId"],
        `items[${index}]`,
      );
      const sourceItemId = string(
        item.sourceItemId,
        `items[${index}].sourceItemId`,
        {
          max: 300,
        },
      );
      const data = clean(
        prayerInput({
          categoryId,
          name: normalizeImportName(
            string(item.name, `items[${index}].name`, {
              required: true,
              max: 200,
            }),
          ),
          body: normalizeImportBody(
            string(item.body, `items[${index}].body`, {
              required: true,
              max: 200000,
              trim: false,
            }),
          ),
          bodyHtml: item.bodyHtml,
          sortOrder: item.sortOrder,
        }),
      );
      normalized.push({ index, sourceItemId, data });
    } catch (error) {
      report.push({
        index,
        sourceItemId: item?.sourceItemId ?? null,
        action: "rejected",
        reason: error?.message ?? "Некорректная строка импорта",
        code: error?.code ?? "VALIDATION_FAILED",
      });
    }
  });
  await validateTagIds(input.tagIds);
  const totalTextSize = normalized.reduce(
    (sum, item) =>
      sum +
      item.data.name.length +
      item.data.body.length +
      (item.data.bodyHtml?.length ?? 0),
    0,
  );
  if (totalTextSize > 2000000)
    throw errors.tooLarge(
      "Суммарный объём импортируемых молитв превышает 2 МБ",
    );

  const category = await repo.findUnique("prayerCategory", {
    where: { id: categoryId },
  });
  if (!category)
    throw errors.notFound("PRAYER_CATEGORY_NOT_FOUND", "Категория не найдена");

  if (comparisonKey(category.name) === comparisonKey("Тестовая категория"))
    throw errors.conflict(
      "PRAYER_TEST_CATEGORY_FORBIDDEN",
      "Служебная тестовая категория исключена из production-каталога",
    );

  const categoryPath = await prayerCategoryPath(category);
  for (const item of normalized) {
    item.normalizedKey = `${comparisonKey(categoryPath)}/${comparisonKey(item.data.name)}`;
  }
  const requestHash = hash({
    categoryId: categoryId.toString(),
    tagIds: input.tagIds,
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
      async (tx) => {
        const rows = await repo.findMany(
          "prayerText",
          {
            where: {
              OR: [{ categoryId }, { importSourceKey: sourceKey }],
            },
          },
          tx,
        );
        const bySourceItem = new Map(
          rows
            .filter(
              (row) =>
                row.importSourceKey === sourceKey && row.importSourceItemId,
            )
            .map((row) => [row.importSourceItemId, row]),
        );
        const byImportKey = new Map(
          rows
            .filter(
              (row) =>
                row.importSourceKey === sourceKey && row.importNormalizedKey,
            )
            .map((row) => [row.importNormalizedKey, row]),
        );
        const byCategoryName = new Map(
          rows
            .filter((row) => row.categoryId === categoryId)
            .map((row) => [comparisonKey(row.name), row]),
        );
        let created = 0;
        let updated = 0;
        let skipped = 0;
        for (const item of normalized) {
          const existing =
            (item.sourceItemId ? bySourceItem.get(item.sourceItemId) : null) ??
            byImportKey.get(item.normalizedKey) ??
            byCategoryName.get(comparisonKey(item.data.name));
          if (existing && mode === "create") {
            skipped += 1;
            report.push({
              index: item.index,
              sourceItemId: item.sourceItemId ?? null,
              action: "skipped",
              reason: "Молитва уже существует",
              code: "DUPLICATE",
              prayerId: existing.id?.toString() ?? null,
            });
            continue;
          }
          if (dryRun) {
            const action = existing ? "updated" : "created";
            if (existing) updated += 1;
            else created += 1;
            report.push({
              index: item.index,
              sourceItemId: item.sourceItemId ?? null,
              action,
              reason: "Предварительная проверка",
              prayerId: existing?.id?.toString() ?? null,
            });
            const virtual = existing ?? {
              id: null,
              status: publicationPolicy,
              categoryId,
              importSourceKey: sourceKey,
              importSourceItemId: item.sourceItemId ?? null,
              importNormalizedKey: item.normalizedKey,
              ...item.data,
            };
            if (item.sourceItemId) bySourceItem.set(item.sourceItemId, virtual);
            byImportKey.set(item.normalizedKey, virtual);
            byCategoryName.set(comparisonKey(item.data.name), virtual);
            continue;
          }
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
            // Preserve tags assigned by editors when refreshing the text.
            ...(existing?.tagIds?.length ? {} : { tagIds: input.tagIds }),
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
          if (existing) updated += 1;
          else created += 1;
          if (item.sourceItemId) bySourceItem.set(item.sourceItemId, prayer);
          byImportKey.set(item.normalizedKey, prayer);
          byCategoryName.set(comparisonKey(item.data.name), prayer);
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
          report.push({
            index: item.index,
            sourceItemId: item.sourceItemId ?? null,
            action: existing ? "updated" : "created",
            reason: null,
            prayerId: prayer.id.toString(),
          });
        }
        report.sort((left, right) => left.index - right.index);
        const summary = {
          created,
          updated,
          skipped,
          rejected: report.filter((item) => item.action === "rejected").length,
          total: input.items.length,
        };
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
      },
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

async function listPrayerImportRuns(filters, pagination) {
  const where = {};
  if (filters.status)
    where.status = string(filters.status, "status", {
      required: true,
      pattern: /^(RUNNING|COMPLETED|FAILED)$/,
    });
  if (filters.sourceKey)
    where.sourceKey = string(filters.sourceKey, "sourceKey", {
      required: true,
      max: 200,
    });
  if (filters.dryRun !== undefined) {
    if (!["true", "false"].includes(String(filters.dryRun)))
      throw errors.badRequest(
        "VALIDATION_FAILED",
        "dryRun должен быть true или false",
      );
    where.dryRun = String(filters.dryRun) === "true";
  }
  const [items, total] = await Promise.all([
    repo.findMany("prayerImportRun", {
      where,
      skip: pagination.skip,
      take: pagination.limit,
      orderBy: { createdAt: "desc" },
    }),
    repo.count("prayerImportRun", { where }),
  ]);
  return { items, total };
}

async function getPrayerImportRun(runId) {
  const run = await repo.findUnique("prayerImportRun", {
    where: { id: runId },
  });
  if (!run)
    throw errors.notFound(
      "PRAYER_IMPORT_RUN_NOT_FOUND",
      "Запуск импорта не найден",
    );
  return run;
}

async function updatePrayer(prayerId, input, actor) {
  const data = clean(prayerInput(input, true));
  if (data.tagIds !== undefined) await validateTagIds(data.tagIds);
  if (data.categoryId) {
    const category = await repo.findUnique("prayerCategory", {
      where: { id: data.categoryId },
    });
    if (!category)
      throw errors.notFound(
        "PRAYER_CATEGORY_NOT_FOUND",
        "Категория не найдена",
      );
  }
  return versionedUpdate(
    "prayerText",
    prayerId,
    input.expectedUpdatedAt,
    { ...data, updatedByUserId: actor.userId },
    {
      entityType: "PRAYER_TEXT",
      actor,
      include: { category: true },
      assertCurrent: data.tagIds === undefined ? requireStoredTags : undefined,
    },
  );
}

async function reorderPrayers(items, actor) {
  if (!Array.isArray(items) || !items.length)
    throw errors.badRequest(
      "REORDER_INVALID",
      "items должен быть непустым массивом",
    );
  const normalized = items.map((item) => ({
    id: id(item.id),
    sortOrder: integer(item.sortOrder, "sortOrder", { min: 0, required: true }),
  }));
  return repo.transaction(async (tx) => {
    const existing = await repo.findMany(
      "prayerText",
      { where: { id: { in: normalized.map((item) => item.id) } } },
      tx,
    );
    if (
      existing.length !== normalized.length ||
      new Set(existing.map((item) => item.categoryId.toString())).size !== 1
    )
      throw errors.conflict(
        "REORDER_CATEGORY_MISMATCH",
        "Молитвы должны существовать в одной категории",
      );
    for (const item of normalized) {
      const current = existing.find((entry) => entry.id === item.id);
      await repo.update(
        "prayerText",
        {
          where: { id: item.id },
          data: { sortOrder: item.sortOrder, updatedByUserId: actor.userId },
        },
        tx,
      );
      await writeWorkflowEvent(tx, {
        entityType: "PRAYER_TEXT",
        entityId: item.id,
        action: "UPDATED",
        fromStatus: current.status,
        toStatus: current.status,
        actorUserId: actor.userId,
        comment: null,
        metadata: { changedFields: ["sortOrder"] },
      });
    }
    return existing.length;
  });
}

const deletePrayer = (prayerId, actor) =>
  deleteDraft("prayerText", prayerId, { entityType: "PRAYER_TEXT", actor });

// Index for discovery cards. Full text remains on the individual prayer page.
async function listPrayerCards(pagination) {
  const where = { status: "PUBLISHED", category: productionCategoryWhere };
  const [items, total] = await Promise.all([
    repo.findMany("prayerText", {
      where,
      select: {
        id: true,
        name: true,
        tagIds: true,
        category: { select: { id: true, name: true, slug: true } },
      },
      skip: pagination.skip,
      take: pagination.limit,
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    }),
    repo.count("prayerText", { where }),
  ]);
  return { items, total };
}

module.exports = {
  listPrayerCards,
  listPublishedCategories,
  getPublishedCategoryBySlug,
  listPublishedPrayersByCategory,
  getPublishedPrayer,
  listPublishedPrayerOptions,
  searchPublishedPrayers,
  listAdminCategories,
  getAdminCategory,
  createPrayerCategory,
  updatePrayerCategory,
  reorderPrayerCategories,
  deletePrayerCategory,
  listAdminPrayers,
  getAdminPrayer,
  createPrayer,
  importPrayers,
  listPrayerImportRuns,
  getPrayerImportRun,
  updatePrayer,
  reorderPrayers,
  deletePrayer,
  assertCategoryParent,
};
