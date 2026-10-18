const repo = require("../repositories/content-repository");
const { errors } = require("../errors/app-error");
const {
  auditedCreate,
  versionedUpdate,
  deleteDraft,
} = require("./crud-service");
const { writeWorkflowEvent } = require("./workflow-service");
const { string, integer, only, id } = require("../utils/validation");
const { sanitizeRichTextHtml } = require("../utils/content");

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
    "categoryId",
    "name",
    "body",
    "bodyHtml",
    "sortOrder",
    ...(patch ? ["expectedUpdatedAt"] : []),
  ]);
  return {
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

async function listPublishedCategories() {
  const categories = await repo.findMany("prayerCategory", {
    where: { status: "PUBLISHED" },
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
    where: { slug, status: "PUBLISHED" },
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
      category: { status: "PUBLISHED" },
    },
    select: {
      ...publicPrayerFields,
      category: { select: publicCategoryFields },
    },
  });
  if (!result) throw errors.notFound("PRAYER_NOT_FOUND", "Молитва не найдена");
  return result;
}

async function searchPublishedPrayers(q, pagination) {
  const query = string(q, "q", { required: true, min: 2, max: 200 });
  const where = {
    status: "PUBLISHED",
    category: { status: "PUBLISHED" },
    OR: [
      { name: { contains: query, mode: "insensitive" } },
      { body: { contains: query, mode: "insensitive" } },
    ],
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
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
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

async function importPrayers(input, actor) {
  only(input, ["categoryId", "items", "sourceFilename"]);
  const categoryId = id(input.categoryId, "categoryId");
  const sourceFilename = string(input.sourceFilename, "sourceFilename", {
    max: 255,
  });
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

  const normalized = input.items.map((item, index) => {
    only(item, ["name", "body", "bodyHtml", "sortOrder"], `items[${index}]`);
    return clean(prayerInput({ ...item, categoryId }));
  });
  const totalTextSize = normalized.reduce(
    (sum, item) =>
      sum + item.name.length + item.body.length + (item.bodyHtml?.length ?? 0),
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

  return repo.transaction(async (tx) => {
    const created = [];
    for (const data of normalized) {
      const prayer = await repo.create(
        "prayerText",
        {
          data: { ...data, createdByUserId: actor.userId },
          include: { category: true },
        },
        tx,
      );
      await writeWorkflowEvent(tx, {
        entityType: "PRAYER_TEXT",
        entityId: prayer.id,
        action: "CREATED",
        fromStatus: null,
        toStatus: prayer.status,
        actorUserId: actor.userId,
        comment: sourceFilename
          ? `Импортировано из ${sourceKind.toUpperCase()}: ${sourceFilename}`
          : `Импортировано из ${sourceKind.toUpperCase()}`,
        metadata: {
          source: sourceKind,
          sourceFilename: sourceFilename ?? null,
        },
      });
      created.push(prayer);
    }
    return created;
  });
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
  listPublishedCategories,
  getPublishedCategoryBySlug,
  listPublishedPrayersByCategory,
  getPublishedPrayer,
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
  updatePrayer,
  reorderPrayers,
  deletePrayer,
  assertCategoryParent,
};
