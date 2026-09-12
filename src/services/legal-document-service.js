const repo = require("../repositories/content-repository");
const { errors } = require("../errors/app-error");
const {
  auditedCreate,
  versionedUpdate,
  deleteDraft,
} = require("./crud-service");
const { only, string, date, enumValue } = require("../utils/validation");
const { stripUnsafeHtml } = require("../utils/content");

const codePattern = /^[a-z][a-z0-9_.-]{1,79}$/;
const clean = (data) =>
  Object.fromEntries(
    Object.entries(data).filter(([, value]) => value !== undefined),
  );
const publicLegalFields = {
  id: true,
  code: true,
  name: true,
  version: true,
  body: true,
  effectiveAt: true,
  publishedAt: true,
  updatedAt: true,
};

function legalInput(input, patch = false) {
  only(input, [
    "code",
    "name",
    "version",
    "body",
    "effectiveAt",
    ...(patch ? ["expectedUpdatedAt"] : []),
  ]);
  return clean({
    code: string(input.code, "code", {
      required: !patch,
      max: 80,
      pattern: codePattern,
    }),
    name: string(input.name, "name", { required: !patch, max: 200 }),
    version: string(input.version, "version", {
      required: !patch,
      max: 30,
      pattern: /^[A-Za-z0-9][A-Za-z0-9._-]*$/,
    }),
    body:
      input.body === undefined
        ? undefined
        : stripUnsafeHtml(
            string(input.body, "body", {
              required: !patch,
              max: 500000,
              trim: false,
            }),
          ),
    effectiveAt:
      input.effectiveAt === null
        ? null
        : date(input.effectiveAt, "effectiveAt"),
  });
}

async function getEffectiveLegalDocument(code, at = new Date()) {
  const item = await repo.findFirst("legalDocument", {
    where: { code, status: "PUBLISHED", effectiveAt: { lte: at } },
    select: publicLegalFields,
    orderBy: { effectiveAt: "desc" },
  });
  if (!item)
    throw errors.notFound(
      "LEGAL_DOCUMENT_NOT_FOUND",
      "Юридический документ не найден",
    );
  return item;
}

function listPublishedLegalVersions(code) {
  return repo.findMany("legalDocument", {
    where: {
      code,
      status: { in: ["PUBLISHED", "ARCHIVED"] },
      publishedAt: { not: null },
    },
    select: {
      id: true,
      code: true,
      name: true,
      version: true,
      effectiveAt: true,
      publishedAt: true,
      status: true,
    },
    orderBy: { effectiveAt: "desc" },
  });
}

async function getPublishedLegalVersion(code, version) {
  const item = await repo.findFirst("legalDocument", {
    where: {
      code,
      version,
      status: { in: ["PUBLISHED", "ARCHIVED"] },
      publishedAt: { not: null },
    },
    select: publicLegalFields,
  });
  if (!item)
    throw errors.notFound(
      "LEGAL_DOCUMENT_NOT_FOUND",
      "Версия документа не найдена",
    );
  return item;
}

async function listAdminLegal(filters, pagination) {
  const where = {};
  if (filters.code) where.code = filters.code;
  if (filters.status)
    where.status = enumValue(filters.status, "status", [
      "DRAFT",
      "IN_REVIEW",
      "REJECTED",
      "PUBLISHED",
      "ARCHIVED",
    ]);
  const [items, total] = await Promise.all([
    repo.findMany("legalDocument", {
      where,
      skip: pagination.skip,
      take: pagination.limit,
      orderBy: { [pagination.sort]: pagination.order },
    }),
    repo.count("legalDocument", { where }),
  ]);
  return { items, total };
}

async function getAdminLegal(documentId) {
  const item = await repo.findUnique("legalDocument", {
    where: { id: documentId },
  });
  if (!item)
    throw errors.notFound("LEGAL_DOCUMENT_NOT_FOUND", "Документ не найден");
  return item;
}

function createLegalDocumentVersion(input, actor) {
  return auditedCreate(
    "legalDocument",
    { ...legalInput(input), createdByUserId: actor.userId },
    "LEGAL_DOCUMENT",
    actor,
  );
}

function updateLegalDocument(documentId, input, actor) {
  return versionedUpdate(
    "legalDocument",
    documentId,
    input.expectedUpdatedAt,
    { ...legalInput(input, true), updatedByUserId: actor.userId },
    { entityType: "LEGAL_DOCUMENT", actor },
  );
}

const deleteLegalDocument = (documentId, actor) =>
  deleteDraft("legalDocument", documentId, {
    entityType: "LEGAL_DOCUMENT",
    actor,
  });

module.exports = {
  getEffectiveLegalDocument,
  listPublishedLegalVersions,
  getPublishedLegalVersion,
  listAdminLegal,
  getAdminLegal,
  createLegalDocumentVersion,
  updateLegalDocument,
  deleteLegalDocument,
};
