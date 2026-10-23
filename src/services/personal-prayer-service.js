const repo = require("../repositories/content-repository");
const { errors } = require("../errors/app-error");
const { enumValue, integer, only, string } = require("../utils/validation");
const { sanitizeRichTextHtml } = require("../utils/content");

const kinds = ["PRAYER", "AKATHIST", "MOLEBEN"];
const clean = (data) =>
  Object.fromEntries(
    Object.entries(data).filter(([, value]) => value !== undefined),
  );

const input = (value, patch = false) => {
  only(value, ["kind", "name", "body", "bodyHtml", "sortOrder"]);
  return clean({
    kind: enumValue(value.kind, "kind", kinds, !patch),
    name: string(value.name, "name", { required: !patch, max: 200 }),
    body: string(value.body, "body", { required: !patch, max: 200000 }),
    bodyHtml:
      value.bodyHtml === undefined
        ? undefined
        : sanitizeRichTextHtml(
            string(value.bodyHtml, "bodyHtml", {
              max: 500000,
              trim: false,
              nullable: true,
            }),
          ),
    sortOrder: integer(value.sortOrder, "sortOrder", { min: 0 }),
  });
};

async function getOwned(prayerId, ownerUserId) {
  const prayer = await repo.findFirst("personalPrayer", {
    where: { id: prayerId, ownerUserId },
  });
  if (!prayer)
    throw errors.notFound(
      "PERSONAL_PRAYER_NOT_FOUND",
      "Личный молитвенный текст не найден",
    );
  return prayer;
}

const list = (ownerUserId) =>
  repo.findMany("personalPrayer", {
    where: { ownerUserId },
    orderBy: [{ kind: "asc" }, { sortOrder: "asc" }, { createdAt: "asc" }],
  });

const create = (value, ownerUserId) =>
  repo.create("personalPrayer", {
    data: { ...input(value), ownerUserId },
  });

async function update(prayerId, value, ownerUserId) {
  await getOwned(prayerId, ownerUserId);
  return repo.update("personalPrayer", {
    where: { id: prayerId },
    data: input(value, true),
  });
}

async function remove(prayerId, ownerUserId) {
  await getOwned(prayerId, ownerUserId);
  await repo.delete("personalPrayer", { where: { id: prayerId } });
}

module.exports = { create, list, remove, update };
