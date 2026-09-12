const repo = require("../repositories/content-repository");
const { errors } = require("../errors/app-error");
const {
  only,
  string,
  boolean,
  integer,
  id,
  enumValue,
} = require("../utils/validation");
const { versionedUpdate } = require("./crud-service");

const types = ["EMAIL", "PHONE", "WHATSAPP", "TELEGRAM"];
const clean = (data) =>
  Object.fromEntries(
    Object.entries(data).filter(([, value]) => value !== undefined),
  );

const listPublicContactChannels = () =>
  repo.findMany("contactChannel", {
    where: { isActive: true },
    select: {
      id: true,
      channelType: true,
      label: true,
      value: true,
      isPrimary: true,
      sortOrder: true,
    },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
  });
const listAdminContactChannels = () =>
  repo.findMany("contactChannel", {
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
  });

function channelInput(input, patch = false) {
  only(input, [
    "channelType",
    "label",
    "value",
    "isActive",
    "isPrimary",
    "sortOrder",
    ...(patch ? ["expectedUpdatedAt"] : []),
  ]);
  return clean({
    channelType: enumValue(input.channelType, "channelType", types, !patch),
    label: string(input.label, "label", { max: 100, nullable: true }),
    value: string(input.value, "value", { required: !patch, max: 320 }),
    isActive: boolean(input.isActive, "isActive"),
    isPrimary: boolean(input.isPrimary, "isPrimary"),
    sortOrder: integer(input.sortOrder, "sortOrder", { min: 0 }),
  });
}

async function createContactChannel(input, actor) {
  const data = channelInput(input);
  return repo.transaction(async (tx) => {
    if (data.isPrimary && (data.isActive ?? true))
      await repo.updateMany(
        "contactChannel",
        {
          where: { channelType: data.channelType, isPrimary: true },
          data: { isPrimary: false, updatedByUserId: actor.userId },
        },
        tx,
      );
    return repo.create(
      "contactChannel",
      { data: { ...data, createdByUserId: actor.userId } },
      tx,
    );
  });
}

async function updateContactChannel(channelId, input, actor) {
  const data = channelInput(input, true);
  const current = await repo.findUnique("contactChannel", {
    where: { id: channelId },
  });
  if (!current)
    throw errors.notFound(
      "CONTACT_CHANNEL_NOT_FOUND",
      "Контактный канал не найден",
    );
  if (!input.expectedUpdatedAt)
    throw errors.badRequest(
      "EXPECTED_UPDATED_AT_REQUIRED",
      "PATCH требует expectedUpdatedAt",
    );
  const expected = new Date(input.expectedUpdatedAt);
  if (Number.isNaN(expected.getTime()))
    throw errors.badRequest(
      "EXPECTED_UPDATED_AT_INVALID",
      "Некорректный expectedUpdatedAt",
    );
  if (current.updatedAt.getTime() !== expected.getTime()) {
    const error = errors.conflict(
      "CONTENT_VERSION_CONFLICT",
      "Объект уже был изменён",
    );
    error.details = [{ actualUpdatedAt: current.updatedAt.toISOString() }];
    throw error;
  }
  if (data.isPrimary && (data.isActive ?? current.isActive)) {
    return repo.transaction(async (tx) => {
      await repo.updateMany(
        "contactChannel",
        {
          where: {
            channelType: data.channelType ?? current.channelType,
            isPrimary: true,
            id: { not: channelId },
          },
          data: { isPrimary: false, updatedByUserId: actor.userId },
        },
        tx,
      );
      const changed = await repo.updateMany(
        "contactChannel",
        {
          where: { id: channelId, updatedAt: expected },
          data: { ...data, updatedByUserId: actor.userId },
        },
        tx,
      );
      if (changed.count !== 1)
        throw errors.conflict(
          "CONTENT_VERSION_CONFLICT",
          "Объект уже был изменён",
        );
      return repo.findUnique(
        "contactChannel",
        { where: { id: channelId } },
        tx,
      );
    });
  }
  if (data.isActive === false) data.isPrimary = false;
  return versionedUpdate("contactChannel", channelId, input.expectedUpdatedAt, {
    ...data,
    updatedByUserId: actor.userId,
  });
}

async function reorderContactChannels(items, actor) {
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
      "contactChannel",
      { where: { id: { in: normalized.map((item) => item.id) } } },
      tx,
    );
    if (existing.length !== normalized.length)
      throw errors.notFound(
        "CONTACT_CHANNEL_NOT_FOUND",
        "Один из каналов не найден",
      );
    for (const item of normalized)
      await repo.update(
        "contactChannel",
        {
          where: { id: item.id },
          data: { sortOrder: item.sortOrder, updatedByUserId: actor.userId },
        },
        tx,
      );
    return existing.length;
  });
}

async function deleteContactChannel(channelId) {
  const item = await repo.findUnique("contactChannel", {
    where: { id: channelId },
  });
  if (!item)
    throw errors.notFound(
      "CONTACT_CHANNEL_NOT_FOUND",
      "Контактный канал не найден",
    );
  await repo.delete("contactChannel", { where: { id: channelId } });
}

module.exports = {
  listPublicContactChannels,
  listAdminContactChannels,
  createContactChannel,
  updateContactChannel,
  reorderContactChannels,
  deleteContactChannel,
};
