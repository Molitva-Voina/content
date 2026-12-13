const { landingPermission } = require("./landing-access");
const crypto = require("node:crypto");
const repo = require("../repositories/content-repository");
const { errors } = require("../errors/app-error");
const outbox = require("./outbox-service");
const { normalizeDomain } = require("../utils/content");
const {
  SECTION_REGISTRY,
  checksum,
  validateLandingDocument,
  validateSeo,
  migrateLegacyDocument,
  defaultLandingDocument,
  ensureLegacyLandingContent,
} = require("./landing-document");

const EDITABLE_STATUSES = ["DRAFT", "REJECTED"];
const DIRECT_PUBLISHABLE_STATUSES = ["DRAFT", "REJECTED", "IN_REVIEW"];
const ACTIVE_ASSET_KINDS = [
  "LANDING_IMAGE",
  "LANDING_VIDEO_POSTER",
  "LANDING_DOCUMENT",
];

function assertObject(value, field) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw errors.badRequest(
      "VALIDATION_FAILED",
      `${field} должен быть объектом`,
      [{ field }],
    );
}

const sectionIds = (document) =>
  new Set(
    Array.isArray(document?.sections)
      ? document.sections.map((section) => section?.id).filter(Boolean)
      : [],
  );

function changedSectionIds(before, after) {
  const previous = new Map(
    Array.isArray(before?.sections)
      ? before.sections.map((section) => [section?.id, JSON.stringify(section)])
      : [],
  );
  const current = new Map(
    Array.isArray(after?.sections)
      ? after.sections.map((section) => [section?.id, JSON.stringify(section)])
      : [],
  );
  return [...new Set([...previous.keys(), ...current.keys()])].filter(
    (id) => previous.get(id) !== current.get(id),
  );
}

async function writeAudit(tx, input) {
  return repo.create(
    "workflowEvent",
    {
      data: {
        entityType: "PAGE",
        entityId: input.pageId,
        action: input.action,
        fromStatus: input.fromStatus ?? null,
        toStatus: input.toStatus ?? null,
        actorUserId: input.actor.userId,
        comment: input.comment ?? null,
        metadata: {
          revisionId: input.revisionId.toString(),
          changedSectionIds: input.changedSectionIds ?? [],
          requestId: input.actor.requestId ?? null,
        },
      },
    },
    tx,
  );
}

async function pageWithRevisions(pageId, client) {
  const page = await repo.findUnique(
    "page",
    {
      where: { id: pageId },
      include: {
        domain: true,
        pageType: true,
        publishedRevision: { include: { assets: true } },
        draftRevision: { include: { assets: true } },
      },
    },
    client,
  );
  if (!page) throw errors.notFound("PAGE_NOT_FOUND", "Страница не найдена");
  return page;
}

async function validatePayload(document, seo, domainName, client) {
  const documentResult = validateLandingDocument(document);
  const seoResult = validateSeo(seo, domainName);
  const errorsList = [...documentResult.errors, ...seoResult.errors];
  const assetIds = [
    ...new Set([...documentResult.assetIds, ...seoResult.assetIds]),
  ];
  if (assetIds.length) {
    const assets = await repo.findMany(
      "asset",
      {
        where: {
          id: { in: assetIds.map((value) => BigInt(value)) },
          kind: { in: ACTIVE_ASSET_KINDS },
          deletedAt: null,
        },
        select: { id: true },
      },
      client,
    );
    const found = new Set(assets.map((asset) => asset.id.toString()));
    for (const assetId of assetIds) {
      if (!found.has(assetId))
        errorsList.push({
          field: "assetId",
          message: `Asset ${assetId} не найден, удалён или имеет недопустимый тип`,
          critical: true,
        });
    }
  }
  return { valid: errorsList.length === 0, errors: errorsList, assetIds };
}

function assertValid(result) {
  if (!result.valid)
    throw errors.unprocessable(
      "LANDING_DOCUMENT_INVALID",
      "Документ лендинга не прошёл проверку",
      result.errors,
    );
}

async function syncAssets(tx, revisionId, assetIds) {
  await repo.deleteMany("pageRevisionAsset", { where: { revisionId } }, tx);
  for (const assetId of assetIds) {
    await repo.create(
      "pageRevisionAsset",
      { data: { revisionId, assetId: BigInt(assetId) } },
      tx,
    );
  }
}

const publicRevision = (page, revision) => {
  const document = revision.document;
  return {
    id: page.id,
    slug: page.slug,
    name: page.name,
    title: page.title,
    description: page.description,
    revision: revision.revisionNumber,
    schemaVersion: revision.schemaVersion,
    document,
    body: JSON.stringify(document),
    seo: revision.seo,
    checksum: revision.checksum,
    publishedAt: revision.publishedAt,
    updatedAt: revision.updatedAt,
  };
};

function withLandingDefaults(revision) {
  if (!revision) return revision;
  return {
    ...revision,
    document: ensureLegacyLandingContent(revision.document),
  };
}

async function resolvePublishedPage(domain, slug = "") {
  const normalized = normalizeDomain(domain);
  const page = await repo.findFirst("page", {
    where: {
      domain: { domainName: { equals: normalized, mode: "insensitive" } },
      slug,
      publishedRevisionId: { not: null },
    },
    include: { publishedRevision: true },
  });
  if (!page?.publishedRevision)
    throw errors.notFound("PAGE_NOT_FOUND", "Страница не найдена");
  const contactChannels = await repo.findMany("contactChannel", {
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
  return {
    ...publicRevision(page, page.publishedRevision),
    contactChannels,
  };
}

async function getEditor(pageId, actor) {
  const page = await pageWithRevisions(pageId);
  return {
    page: {
      id: page.id,
      domainId: page.domainId,
      pageTypeId: page.pageTypeId,
      slug: page.slug,
      internalName: page.name,
      domain: page.domain,
      pageType: page.pageType,
    },
    publishedRevision: withLandingDefaults(page.publishedRevision),
    draftRevision: withLandingDefaults(page.draftRevision),
    permissions: [...actor.permissions].filter((permission) =>
      [
        landingPermission,
        "content.cms.manage",
        "content.review",
        "content.publish",
      ].includes(permission),
    ),
    sectionTypes: Object.entries(SECTION_REGISTRY).map(([type, variants]) => ({
      type,
      variants,
    })),
    serverVersion: "landing-cms-v2",
  };
}

async function listRevisions(pageId) {
  await pageWithRevisions(pageId);
  return repo.findMany("pageRevision", {
    where: { pageId },
    orderBy: { revisionNumber: "desc" },
    select: {
      id: true,
      revisionNumber: true,
      schemaVersion: true,
      status: true,
      version: true,
      checksum: true,
      basedOnRevisionId: true,
      createdByUserId: true,
      updatedByUserId: true,
      publishedByUserId: true,
      createdAt: true,
      updatedAt: true,
      publishedAt: true,
    },
  });
}

async function createDraft(pageId, actor) {
  return repo.transaction(async (tx) => {
    const page = await pageWithRevisions(pageId, tx);
    if (page.draftRevision)
      throw errors.conflict(
        "PAGE_DRAFT_EXISTS",
        "У страницы уже есть активный черновик",
      );
    const latest = await repo.findFirst(
      "pageRevision",
      { where: { pageId }, orderBy: { revisionNumber: "desc" } },
      tx,
    );
    let document = page.publishedRevision?.document;
    if (!document && page.body) {
      try {
        const parsed = JSON.parse(page.body);
        document =
          parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? parsed
            : null;
      } catch {
        document = null;
      }
    }
    document ??= defaultLandingDocument();
    let seo = page.publishedRevision?.seo ?? {
      title: page.title,
      description: page.description || page.title,
      canonicalUrl: page.canonicalUrl,
      robots: "index,follow",
    };
    let migrationReport = null;
    if (document?.schemaVersion === 1) {
      const migrated = migrateLegacyDocument(document);
      document = migrated.document;
      migrationReport = migrated.report;
    }
    document = ensureLegacyLandingContent(document);
    const result = await validatePayload(
      document,
      seo,
      page.domain.domainName,
      tx,
    );
    if (!result.valid && document.sections.length === 0) {
      seo = {
        title: String(page.title || "Страница").slice(0, 70),
        description: String(page.description || page.title || "Страница").slice(
          0,
          180,
        ),
        canonicalUrl:
          page.canonicalUrl ||
          `https://${page.domain.domainName}/${page.slug}`.replace(/\/$/, "/"),
        robots: "index,follow",
      };
    }
    const draft = await repo.create(
      "pageRevision",
      {
        data: {
          pageId,
          revisionNumber: (latest?.revisionNumber ?? 0) + 1,
          schemaVersion: 2,
          status: "DRAFT",
          document,
          seo,
          basedOnRevisionId: page.publishedRevisionId,
          checksum: checksum(document, seo),
          createdByUserId: actor.userId,
        },
      },
      tx,
    );
    await syncAssets(tx, draft.id, result.assetIds);
    await repo.update(
      "page",
      {
        where: { id: pageId },
        data: { draftRevisionId: draft.id, updatedByUserId: actor.userId },
      },
      tx,
    );
    await writeAudit(tx, {
      pageId,
      revisionId: draft.id,
      action: "CREATED",
      toStatus: "DRAFT",
      actor,
      changedSectionIds: [...sectionIds(document)],
      comment: migrationReport
        ? `Migrated schema v1: ${JSON.stringify(migrationReport)}`
        : null,
    });
    return draft;
  });
}

async function getRevision(revisionId, client) {
  const revision = await repo.findUnique(
    "pageRevision",
    {
      where: { id: revisionId },
      include: { page: { include: { domain: true } } },
    },
    client,
  );
  if (!revision)
    throw errors.notFound("PAGE_REVISION_NOT_FOUND", "Ревизия не найдена");
  return revision;
}

async function updateRevision(revisionId, input, actor) {
  assertObject(input, "body");
  const allowed = new Set(["document", "seo", "expectedVersion"]);
  const unknown = Object.keys(input).filter((key) => !allowed.has(key));
  if (unknown.length)
    throw errors.badRequest(
      "UNKNOWN_FIELD",
      "Переданы неизвестные поля",
      unknown.map((field) => ({ field })),
    );
  if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1)
    throw errors.badRequest(
      "EXPECTED_VERSION_REQUIRED",
      "expectedVersion должен быть положительным целым числом",
    );
  return repo.transaction(async (tx) => {
    const current = await getRevision(revisionId, tx);
    if (!EDITABLE_STATUSES.includes(current.status))
      throw errors.conflict(
        "REVISION_IMMUTABLE",
        "Изменять можно только DRAFT или REJECTED ревизию",
      );
    const document = input.document ?? current.document;
    const seo = input.seo ?? current.seo;
    const result = await validatePayload(
      document,
      seo,
      current.page.domain.domainName,
      tx,
    );
    assertValid(result);
    const changed = changedSectionIds(current.document, document);
    const updated = await repo.updateMany(
      "pageRevision",
      {
        where: {
          id: revisionId,
          version: input.expectedVersion,
          status: { in: EDITABLE_STATUSES },
        },
        data: {
          document,
          seo,
          schemaVersion: 2,
          checksum: checksum(document, seo),
          version: { increment: 1 },
          updatedByUserId: actor.userId,
          status: current.status === "REJECTED" ? "DRAFT" : current.status,
        },
      },
      tx,
    );
    if (updated.count !== 1)
      throw errors.conflict(
        "REVISION_VERSION_CONFLICT",
        "Ревизия была изменена другим пользователем",
      );
    await syncAssets(tx, revisionId, result.assetIds);
    const saved = await getRevision(revisionId, tx);
    await writeAudit(tx, {
      pageId: current.pageId,
      revisionId,
      action: "UPDATED",
      fromStatus: current.status,
      toStatus: saved.status,
      actor,
      changedSectionIds: changed,
    });
    return saved;
  });
}

async function validateRevision(revisionId) {
  const revision = await getRevision(revisionId);
  return validatePayload(
    revision.document,
    revision.seo,
    revision.page.domain.domainName,
  );
}

async function transition(revisionId, action, comment, actor) {
  const transitions = {
    submit: ["DRAFT", "IN_REVIEW", "SUBMITTED"],
    reject: ["IN_REVIEW", "REJECTED", "REJECTED"],
  };
  const rule = transitions[action];
  if (!rule)
    throw errors.badRequest("WORKFLOW_ACTION_INVALID", "Неизвестное действие");
  if (action === "reject" && !String(comment ?? "").trim())
    throw errors.unprocessable(
      "WORKFLOW_COMMENT_REQUIRED",
      "Для отклонения обязателен комментарий",
    );
  return repo.transaction(async (tx) => {
    const revision = await getRevision(revisionId, tx);
    if (revision.status !== rule[0])
      throw errors.conflict(
        "WORKFLOW_TRANSITION_INVALID",
        `Переход ${revision.status} -> ${rule[1]} запрещён`,
      );
    const updated = await repo.update(
      "pageRevision",
      {
        where: { id: revisionId },
        data: { status: rule[1], updatedByUserId: actor.userId },
      },
      tx,
    );
    await writeAudit(tx, {
      pageId: revision.pageId,
      revisionId,
      action: rule[2],
      fromStatus: revision.status,
      toStatus: rule[1],
      actor,
      comment: comment?.trim() || null,
    });
    return updated;
  });
}

async function publishRevision(revisionId, actor) {
  return repo.transaction(async (tx) => {
    const revision = await getRevision(revisionId, tx);
    if (revision.status !== "IN_REVIEW")
      throw errors.conflict(
        "WORKFLOW_TRANSITION_INVALID",
        "Публиковать можно только ревизию IN_REVIEW",
      );
    const result = await validatePayload(
      revision.document,
      revision.seo,
      revision.page.domain.domainName,
      tx,
    );
    assertValid(result);
    const now = new Date();
    const page = await pageWithRevisions(revision.pageId, tx);
    if (page.publishedRevisionId) {
      await repo.update(
        "pageRevision",
        {
          where: { id: page.publishedRevisionId },
          data: { status: "ARCHIVED", updatedByUserId: actor.userId },
        },
        tx,
      );
    }
    const published = await repo.update(
      "pageRevision",
      {
        where: { id: revisionId },
        data: {
          status: "PUBLISHED",
          publishedAt: now,
          publishedByUserId: actor.userId,
          updatedByUserId: actor.userId,
        },
      },
      tx,
    );
    await repo.update(
      "page",
      {
        where: { id: revision.pageId },
        data: {
          publishedRevisionId: revisionId,
          draftRevisionId: null,
          status: "PUBLISHED",
          publishedAt: now,
          publishedByUserId: actor.userId,
          updatedByUserId: actor.userId,
        },
      },
      tx,
    );
    await writeAudit(tx, {
      pageId: revision.pageId,
      revisionId,
      action: "PUBLISHED",
      fromStatus: revision.status,
      toStatus: "PUBLISHED",
      actor,
      changedSectionIds: changedSectionIds(
        page.publishedRevision?.document,
        revision.document,
      ),
    });
    await outbox.recordDomainEvent(tx, "content.item.published.v1", {
      itemId: revision.pageId.toString(),
      itemType: "page",
      status: "PUBLISHED",
    });
    return published;
  });
}

async function publishRevisionUpdate(revisionId, input, actor) {
  assertObject(input, "body");
  const allowed = new Set(["document", "seo", "expectedVersion"]);
  const unknown = Object.keys(input).filter((key) => !allowed.has(key));
  if (unknown.length)
    throw errors.badRequest(
      "UNKNOWN_FIELD",
      "Переданы неизвестные поля",
      unknown.map((field) => ({ field })),
    );
  if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1)
    throw errors.badRequest(
      "EXPECTED_VERSION_REQUIRED",
      "expectedVersion должен быть положительным целым числом",
    );

  return repo.transaction(async (tx) => {
    const current = await getRevision(revisionId, tx);
    if (!DIRECT_PUBLISHABLE_STATUSES.includes(current.status))
      throw errors.conflict(
        "REVISION_IMMUTABLE",
        "Сразу публиковать можно только DRAFT, REJECTED или IN_REVIEW ревизию",
      );

    const document = input.document ?? current.document;
    const seo = input.seo ?? current.seo;
    const result = await validatePayload(
      document,
      seo,
      current.page.domain.domainName,
      tx,
    );
    assertValid(result);

    const page = await pageWithRevisions(current.pageId, tx);
    const now = new Date();
    const updated = await repo.updateMany(
      "pageRevision",
      {
        where: {
          id: revisionId,
          version: input.expectedVersion,
          status: { in: DIRECT_PUBLISHABLE_STATUSES },
        },
        data: {
          document,
          seo,
          schemaVersion: 2,
          checksum: checksum(document, seo),
          version: { increment: 1 },
          status: "PUBLISHED",
          publishedAt: now,
          publishedByUserId: actor.userId,
          updatedByUserId: actor.userId,
        },
      },
      tx,
    );
    if (updated.count !== 1)
      throw errors.conflict(
        "REVISION_VERSION_CONFLICT",
        "Ревизия была изменена или опубликована другим пользователем",
      );

    await syncAssets(tx, revisionId, result.assetIds);
    if (page.publishedRevisionId && page.publishedRevisionId !== revisionId) {
      await repo.update(
        "pageRevision",
        {
          where: { id: page.publishedRevisionId },
          data: { status: "ARCHIVED", updatedByUserId: actor.userId },
        },
        tx,
      );
    }
    await repo.update(
      "page",
      {
        where: { id: current.pageId },
        data: {
          publishedRevisionId: revisionId,
          draftRevisionId: null,
          status: "PUBLISHED",
          publishedAt: now,
          publishedByUserId: actor.userId,
          updatedByUserId: actor.userId,
        },
      },
      tx,
    );

    const published = await getRevision(revisionId, tx);
    await writeAudit(tx, {
      pageId: current.pageId,
      revisionId,
      action: "PUBLISHED",
      fromStatus: current.status,
      toStatus: "PUBLISHED",
      actor,
      changedSectionIds: changedSectionIds(
        page.publishedRevision?.document,
        document,
      ),
    });
    await outbox.recordDomainEvent(tx, "content.item.published.v1", {
      itemId: current.pageId.toString(),
      itemType: "page",
      status: "PUBLISHED",
    });
    return published;
  });
}

async function rollback(pageId, sourceRevisionId, actor) {
  return repo.transaction(async (tx) => {
    const page = await pageWithRevisions(pageId, tx);
    const source = await getRevision(sourceRevisionId, tx);
    if (source.pageId !== pageId)
      throw errors.badRequest(
        "REVISION_PAGE_MISMATCH",
        "Ревизия принадлежит другой странице",
      );
    if (!["PUBLISHED", "ARCHIVED"].includes(source.status))
      throw errors.conflict(
        "ROLLBACK_SOURCE_INVALID",
        "Rollback возможен только из опубликованной или архивной ревизии",
      );
    if (page.draftRevisionId) {
      await repo.update(
        "pageRevision",
        {
          where: { id: page.draftRevisionId },
          data: { status: "ARCHIVED", updatedByUserId: actor.userId },
        },
        tx,
      );
    }
    const latest = await repo.findFirst(
      "pageRevision",
      { where: { pageId }, orderBy: { revisionNumber: "desc" } },
      tx,
    );
    const document = ensureLegacyLandingContent(source.document);
    const draft = await repo.create(
      "pageRevision",
      {
        data: {
          pageId,
          revisionNumber: (latest?.revisionNumber ?? 0) + 1,
          schemaVersion: source.schemaVersion,
          status: "DRAFT",
          document,
          seo: source.seo,
          basedOnRevisionId: source.id,
          checksum: checksum(document, source.seo),
          createdByUserId: actor.userId,
        },
      },
      tx,
    );
    const sourceAssets = await repo.findMany(
      "pageRevisionAsset",
      { where: { revisionId: source.id }, select: { assetId: true } },
      tx,
    );
    await syncAssets(
      tx,
      draft.id,
      sourceAssets.map((item) => item.assetId.toString()),
    );
    await repo.update(
      "page",
      {
        where: { id: pageId },
        data: { draftRevisionId: draft.id, updatedByUserId: actor.userId },
      },
      tx,
    );
    await writeAudit(tx, {
      pageId,
      revisionId: draft.id,
      action: "RESTORED",
      toStatus: "DRAFT",
      actor,
      changedSectionIds: [...sectionIds(draft.document)],
      comment: `Rollback from revision ${source.revisionNumber}`,
    });
    return draft;
  });
}

async function createPreviewToken(revisionId) {
  await getRevision(revisionId);
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
  await repo.create("pagePreviewToken", {
    data: {
      revisionId,
      tokenHash: crypto.createHash("sha256").update(token).digest("hex"),
      expiresAt,
    },
  });
  return { token, expiresAt, expiresIn: 300 };
}

async function consumePreviewToken(token) {
  if (!/^[A-Za-z0-9_-]{40,100}$/.test(String(token ?? "")))
    throw errors.notFound(
      "PREVIEW_TOKEN_INVALID",
      "Preview token недействителен",
    );
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  return repo.transaction(async (tx) => {
    const preview = await repo.findUnique(
      "pagePreviewToken",
      {
        where: { tokenHash },
        include: { revision: { include: { page: true } } },
      },
      tx,
    );
    if (!preview || preview.usedAt || preview.expiresAt <= new Date())
      throw errors.notFound(
        "PREVIEW_TOKEN_INVALID",
        "Preview token недействителен",
      );
    const consumed = await repo.updateMany(
      "pagePreviewToken",
      { where: { id: preview.id, usedAt: null }, data: { usedAt: new Date() } },
      tx,
    );
    if (consumed.count !== 1)
      throw errors.notFound(
        "PREVIEW_TOKEN_INVALID",
        "Preview token уже использован",
      );
    return publicRevision(preview.revision.page, preview.revision);
  });
}

module.exports = {
  resolvePublishedPage,
  getEditor,
  listRevisions,
  createDraft,
  updateRevision,
  validateRevision,
  submitRevision: (revisionId, actor) =>
    transition(revisionId, "submit", null, actor),
  rejectRevision: (revisionId, comment, actor) =>
    transition(revisionId, "reject", comment, actor),
  publishRevision,
  publishRevisionUpdate,
  rollback,
  createPreviewToken,
  consumePreviewToken,
  validatePayload,
  changedSectionIds,
  withLandingDefaults,
};
