const { prisma } = require("../config/prisma");

const delegate = (model, client = prisma) => client[model];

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
  update: (model, args, client) => delegate(model, client).update(args),
  updateMany: (model, args, client) => delegate(model, client).updateMany(args),
  delete: (model, args, client) => delegate(model, client).delete(args),
  deleteMany: (model, args, client) => delegate(model, client).deleteMany(args),
};

module.exports = repo;
