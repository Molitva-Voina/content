const repo = require("../repositories/content-repository");
const { errors } = require("../errors/app-error");
const { only, string } = require("../utils/validation");

const select = { id: true, name: true };

function listTags() {
  return repo.findMany("catalogTag", { select, orderBy: { name: "asc" } });
}

async function createTag(input, actor) {
  only(input, ["name"]);
  const name = string(input.name, "name", { required: true, max: 60 })
    .normalize("NFC")
    .replace(/\s+/gu, " ");
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,()«»'’–—-]*$/u.test(name))
    throw errors.unprocessable("TAG_NAME_INVALID", "Проверьте название тега");
  const normalizedName = name.toLowerCase().replaceAll("ё", "е");
  try {
    return await repo.create("catalogTag", {
      data: { name, normalizedName, createdByUserId: actor.userId },
      select,
    });
  } catch (error) {
    if (error.code === "P2002")
      throw errors.conflict("TAG_EXISTS", "Такой тег уже есть");
    throw error;
  }
}

const validId = (id) => Number.isInteger(id) && id > 0 && id <= 2147483647;

function tagFilter(tagId) {
  if (tagId === undefined) return {};
  if (
    typeof tagId !== "string" ||
    !/^[1-9]\d{0,9}$/.test(tagId) ||
    !validId(Number(tagId))
  )
    throw errors.badRequest("TAG_ID_INVALID", "Некорректный тег");
  return { tagIds: { has: Number(tagId) } };
}

function checkTagIds(ids) {
  if (
    !Array.isArray(ids) ||
    ids.length < 1 ||
    ids.length > 5 ||
    !ids.every(validId) ||
    new Set(ids).size !== ids.length
  )
    throw errors.unprocessable(
      "TAG_IDS_INVALID",
      "Выберите от одного до пяти разных тегов",
    );
}

// PATCH may omit tagIds only if the locked row already satisfies the limit.
function requireStoredTags(current) {
  checkTagIds(current.tagIds);
}

async function validateTagIds(ids) {
  checkTagIds(ids);
  if (
    (await repo.count("catalogTag", { where: { id: { in: ids } } })) !==
      ids.length
  )
    throw errors.unprocessable("TAG_NOT_FOUND", "Выберите теги из справочника");
}

module.exports = { listTags, createTag, tagFilter, validateTagIds, requireStoredTags };
