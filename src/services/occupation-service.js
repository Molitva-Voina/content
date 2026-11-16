const repo = require("../repositories/content-repository");
const { errors } = require("../errors/app-error");
const { only, string, boolean, integer } = require("../utils/validation");
const { plainText } = require("../utils/content");
const { versionedUpdate } = require("./crud-service");

const clean = (data) =>
  Object.fromEntries(
    Object.entries(data).filter(([, value]) => value !== undefined),
  );

const normalizeOccupationName = (value) =>
  plainText(value)
    .normalize("NFKC")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const occupationKey = (value) =>
  normalizeOccupationName(value).toLocaleLowerCase("ru-RU").replace(/ё/g, "е");

function occupationInput(input, patch = false) {
  only(input, [
    "name",
    "isActive",
    "sortOrder",
    ...(patch ? ["expectedUpdatedAt"] : []),
  ]);
  const rawName = string(input.name, "name", {
    required: !patch,
    max: 200,
  });
  const name =
    rawName === undefined ? undefined : normalizeOccupationName(rawName);
  if (name !== undefined && !name)
    throw errors.unprocessable(
      "OCCUPATION_INVALID",
      "Род деятельности не может состоять из HTML",
      [{ field: "name" }],
    );
  return clean({
    name,
    normalizedName: name === undefined ? undefined : occupationKey(name),
    isActive: boolean(input.isActive, "isActive"),
    sortOrder: integer(input.sortOrder, "sortOrder", { min: 0 }),
  });
}

const listPublicOccupations = () =>
  repo.findMany("occupation", {
    where: { isActive: true },
    select: { id: true, name: true, sortOrder: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }, { id: "asc" }],
  });

const listAdminOccupations = () =>
  repo.findMany("occupation", {
    orderBy: [{ isActive: "desc" }, { sortOrder: "asc" }, { name: "asc" }],
  });

async function createOccupation(input, actor) {
  const data = occupationInput(input);
  try {
    return await repo.create("occupation", {
      data: { ...data, createdByUserId: actor.userId },
    });
  } catch (error) {
    if (error?.code === "P2002")
      throw errors.conflict(
        "OCCUPATION_ALREADY_EXISTS",
        "Такой род деятельности уже существует",
      );
    throw error;
  }
}

async function updateOccupation(occupationId, input, actor) {
  const data = occupationInput(input, true);
  const current = await repo.findUnique("occupation", {
    where: { id: occupationId },
  });
  if (!current)
    throw errors.notFound("OCCUPATION_NOT_FOUND", "Род деятельности не найден");
  if (!input.expectedUpdatedAt)
    throw errors.badRequest(
      "EXPECTED_UPDATED_AT_REQUIRED",
      "PATCH требует expectedUpdatedAt",
    );
  try {
    return await versionedUpdate(
      "occupation",
      occupationId,
      input.expectedUpdatedAt,
      { ...data, updatedByUserId: actor.userId },
    );
  } catch (error) {
    if (error?.code === "P2002")
      throw errors.conflict(
        "OCCUPATION_ALREADY_EXISTS",
        "Такой род деятельности уже существует",
      );
    throw error;
  }
}

async function resolveContactOccupation(
  { occupationId, occupation },
  actor,
  client,
) {
  if (occupationId) {
    const existing = await repo.findFirst(
      "occupation",
      { where: { id: occupationId, isActive: true } },
      client,
    );
    if (!existing)
      throw errors.unprocessable(
        "OCCUPATION_INVALID",
        "Выбранный род деятельности недоступен",
        [{ field: "occupationId" }],
      );
    return { occupationId: existing.id, occupation: existing.name };
  }
  const name = normalizeOccupationName(occupation);
  const normalizedName = occupationKey(name);
  const entry = await repo.upsert(
    "occupation",
    {
      where: { normalizedName },
      create: {
        name,
        normalizedName,
        isActive: false,
        createdByUserId: actor?.userId ?? null,
      },
      update: {},
    },
    client,
  );
  return { occupationId: entry.id, occupation: entry.name };
}

module.exports = {
  normalizeOccupationName,
  occupationKey,
  listPublicOccupations,
  listAdminOccupations,
  createOccupation,
  updateOccupation,
  resolveContactOccupation,
};
