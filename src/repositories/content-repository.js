const { prisma } = require("../config/prisma");

const { errors } = require("../errors/app-error");

function requireTransaction(tx) {
  if (!tx || tx === prisma || typeof tx.$transaction === "function")
    throw new TypeError(
      "Content mutation requires an active transaction client",
    );
}

function versionFilter(current) {
  if (
    !(current.updatedAt instanceof Date) ||
    current.id == null ||
    !current.status
  )
    throw new TypeError("Missing version of locked content");
  // Prisma exposes milliseconds while PostgreSQL stores microseconds.
  // The row lock prevents changes within that same millisecond.
  return {
    id: current.id,
    status: current.status,
    updatedAt: {
      gte: current.updatedAt,
      lt: new Date(current.updatedAt.getTime() + 1),
    },
  };
}

async function changeVersion(tx, model, current, data) {
  requireTransaction(tx);
  const where = versionFilter(current);
  try {
    if (data === null) return await repo.delete(model, { where }, tx);
    const updatedAt = new Date(
      Math.max(Date.now(), current.updatedAt.getTime() + 1),
    );
    return await repo.update(
      model,
      { where, data: { ...data, updatedAt } },
      tx,
    );
  } catch (error) {
    if (error?.code !== "P2025") throw error;
    throw errors.conflict("CONTENT_VERSION_CONFLICT", "Объект уже был изменён");
  }
}

const delegate = (model, client = prisma) => client[model];

const tableByModel = Object.freeze({
  contactChannel: "contact_channels",
  legalDocument: "legal_documents",
  libraryBook: "library_books",
  page: "pages",
  pageType: "page_types",
  prayerCategory: "prayer_categories",
  prayerText: "prayer_texts",
  seoDomain: "seo_domains",
});

const repo = {
  transaction: (work, options) =>
    prisma.$transaction((tx) => work(tx), options),
  ping: () => prisma.$queryRaw`SELECT 1`,
  checkSchema: async () => {
    const rows = await prisma.$queryRaw`
      SELECT
        to_regclass('content.outbox_events') IS NOT NULL AS content_ready,
        COUNT(*) FILTER (
          WHERE finished_at IS NULL AND rolled_back_at IS NULL
        )::int AS failed_migrations
      FROM content._prisma_migrations
    `;
    return rows[0]?.content_ready === true && rows[0]?.failed_migrations === 0;
  },
  findMany: (model, args, client) => delegate(model, client).findMany(args),
  findFirst: (model, args, client) => delegate(model, client).findFirst(args),
  findUnique: (model, args, client) => delegate(model, client).findUnique(args),
  count: (model, args, client) => delegate(model, client).count(args),
  create: (model, args, client) => delegate(model, client).create(args),
  upsert: (model, args, client) => delegate(model, client).upsert(args),
  update: (model, args, client) => delegate(model, client).update(args),
  updateMany: (model, args, client) => delegate(model, client).updateMany(args),
  transition: (tx, model, current, data) => {
    if (!data?.status) throw new TypeError("Missing target status");
    return changeVersion(tx, model, current, data);
  },
  deleteVersion: (tx, model, current) =>
    changeVersion(tx, model, current, null),
  lockById: async (model, id, client) => {
    requireTransaction(client);
    const table = tableByModel[model];
    if (!table)
      throw new Error(`Row locking is not configured for model ${model}`);
    const rows = await client.$queryRawUnsafe(
      `SELECT id FROM content.${table} WHERE id = $1 FOR UPDATE`,
      id,
    );
    return rows.length === 1;
  },
  delete: (model, args, client) => delegate(model, client).delete(args),
  deleteMany: (model, args, client) => delegate(model, client).deleteMany(args),
};

module.exports = repo;
