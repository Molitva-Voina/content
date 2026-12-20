const { errors } = require("../errors/app-error");

function parseQuery(query, options = {}) {
  const allowed = new Set([
    "page",
    "limit",
    "sort",
    "order",
    ...(options.filters ?? []),
  ]);
  const unknown = Object.keys(query).filter((key) => !allowed.has(key));
  if (unknown.length)
    throw errors.badRequest(
      "UNKNOWN_FILTER",
      "Неизвестный параметр запроса",
      unknown.map((field) => ({ field })),
    );
  const page = query.page === undefined ? 1 : Number(query.page);
  const limit = query.limit === undefined ? 20 : Number(query.limit);
  if (
    !Number.isInteger(page) ||
    page < 1 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100
  ) {
    throw errors.badRequest("PAGINATION_INVALID", "Некорректная пагинация");
  }
  const sort = query.sort ?? options.defaultSort ?? "updatedAt";
  if (!(options.sorts ?? ["updatedAt"]).includes(sort))
    throw errors.badRequest("SORT_INVALID", "Недопустимое поле сортировки");
  const order = query.order ?? options.defaultOrder ?? "desc";
  if (!["asc", "desc"].includes(order))
    throw errors.badRequest("ORDER_INVALID", "Допустимы order=asc|desc");
  return { page, limit, skip: (page - 1) * limit, sort, order };
}

const pageMeta = (page, limit, total) => ({
  page,
  limit,
  total,
  totalPages: Math.ceil(total / limit),
});

// Prisma contains uses ILIKE on PostgreSQL. Treat user input literally.
const searchContains = (value) => ({
  contains: value.replace(/[\\%_]/g, "\\$&"),
  mode: "insensitive",
});

module.exports = { parseQuery, pageMeta, searchContains };
