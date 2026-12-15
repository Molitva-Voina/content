const repo = require("../repositories/content-repository");
const { errors } = require("../errors/app-error");
const {
  auditedCreate,
  versionedUpdate,
  deleteDraft,
} = require("./crud-service");
const { writeWorkflowEvent } = require("./workflow-service");
const { string, integer, only, id } = require("../utils/validation");
const { searchContains } = require("../utils/query");
const {
  prayerInput,
  clean,
  normalizeImportName,
  normalizeImportBody,
  comparisonKey,
} = require("./prayer-import-plan");
const { importPrayers } = require("./prayer-import-service");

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

async function searchPublishedPrayers(q, pagination) {
  const contains = searchContains(string(q, "q", { required: true, min: 2, max: 200 }));
  const where = {
    status: "PUBLISHED",
    category: productionCategoryWhere,
    OR: [{ name: contains }, { body: contains }],
  };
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
    { entityType: "PRAYER_TEXT", actor, include: { category: true } },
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

module.exports = {
  categoryInput,
  prayerInput,
  normalizeImportName,
  normalizeImportBody,
  comparisonKey,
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
