const { checkLandingPage } = require("./landing-access");
const repo = require("../repositories/content-repository");
const { errors } = require("../errors/app-error");
const outbox = require("./outbox-service");

const resources = {
  PRAYER_CATEGORY: { model: "prayerCategory", entityType: "PRAYER_CATEGORY" },
  PRAYER_TEXT: { model: "prayerText", entityType: "PRAYER_TEXT" },
  LIBRARY_BOOK: { model: "libraryBook", entityType: "LIBRARY_BOOK" },
  PAGE: { model: "page", entityType: "PAGE" },
  LEGAL_DOCUMENT: { model: "legalDocument", entityType: "LEGAL_DOCUMENT" },
};

const transitions = {
  DRAFT: { submit: ["IN_REVIEW", "SUBMITTED", "content.review"] },
  REJECTED: { restore: ["DRAFT", "RESTORED", null] },
  IN_REVIEW: {
    reject: ["REJECTED", "REJECTED", "content.review"],
    publish: ["PUBLISHED", "PUBLISHED", "content.publish"],
  },
  PUBLISHED: { archive: ["ARCHIVED", "ARCHIVED", "content.publish"] },
  ARCHIVED: { restore: ["DRAFT", "RESTORED", "content.publish"] },
};

function assertTransitionAllowed(status, action) {
  const transition = transitions[status]?.[String(action).toLowerCase()];
  if (!transition)
    throw errors.conflict(
      "WORKFLOW_TRANSITION_INVALID",
      `Переход ${status} -> ${action} запрещён`,
    );
  return transition;
}

function writeWorkflowEvent(client, event) {
  return repo.create("workflowEvent", { data: event }, client);
}

// Acquire locks in one order, then apply transitions in the caller's order.
async function lockWorkflowRows(tx, entityType, ids, action) {
  const resource = resources[entityType];
  if (!resource)
    throw errors.badRequest("ENTITY_TYPE_INVALID", "Неизвестный тип контента");
  if (entityType === "LEGAL_DOCUMENT" && action === "publish") {
    // Publishing also archives a different row. Serialize these rare multi-version writes.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('content.legal.publish'))`;
  }
  for (const id of [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!(await repo.lockById(resource.model, id, tx)))
      throw errors.notFound("CONTENT_NOT_FOUND", "Материал не найден");
  }
}

async function transitionEntityInTransaction(
  tx,
  entityType,
  entityId,
  action,
  comment,
  actor,
) {
  const resource = resources[entityType];
  const current = await repo.findUnique(
    resource.model,
    { where: { id: entityId } },
    tx,
  );
  if (!current)
    throw errors.notFound("CONTENT_NOT_FOUND", "Материал не найден");
  if (entityType === "PAGE") checkLandingPage(actor, current.slug);
  const [toStatus, workflowAction, permission] = assertTransitionAllowed(
    current.status,
    action,
  );
  if (permission && !actor.permissions.has(permission))
    throw errors.forbidden(
      "PERMISSION_DENIED",
      `Требуется permission: ${permission}`,
    );
  if (action === "reject" && !String(comment ?? "").trim())
    throw errors.unprocessable(
      "WORKFLOW_COMMENT_REQUIRED",
      "Для отклонения обязателен комментарий",
    );

  if (entityType === "PRAYER_TEXT" && action === "publish") {
    const category = await repo.findUnique(
      "prayerCategory",
      { where: { id: current.categoryId } },
      tx,
    );
    if (category?.status !== "PUBLISHED")
      throw errors.conflict(
        "PRAYER_CATEGORY_NOT_PUBLISHED",
        "Сначала опубликуйте категорию молитвы",
      );
  }
  if (entityType === "LIBRARY_BOOK" && action === "publish") {
    const document = current.documentAssetId
      ? await repo.findFirst(
          "asset",
          {
            where: {
              id: current.documentAssetId,
              kind: "BOOK_DOCUMENT",
              deletedAt: null,
            },
          },
          tx,
        )
      : null;
    if (!document)
      throw errors.unprocessable(
        "BOOK_DOCUMENT_REQUIRED",
        "Для публикации книги загрузите PDF-документ",
      );
  }
  if (
    entityType === "PRAYER_CATEGORY" &&
    action === "publish" &&
    current.parentId
  ) {
    const parent = await repo.findUnique(
      "prayerCategory",
      { where: { id: current.parentId } },
      tx,
    );
    if (parent?.status !== "PUBLISHED")
      throw errors.conflict(
        "PRAYER_CATEGORY_PARENT_NOT_PUBLISHED",
        "Сначала опубликуйте родительскую категорию",
      );
  }
  if (entityType === "PRAYER_CATEGORY" && action === "archive") {
    const publishedChildren = await repo.count(
      "prayerCategory",
      { where: { parentId: current.id, status: "PUBLISHED" } },
      tx,
    );
    if (publishedChildren)
      throw errors.conflict(
        "PRAYER_CATEGORY_HAS_PUBLISHED_CHILDREN",
        "Сначала архивируйте дочерние категории",
      );
  }
  if (
    entityType === "LEGAL_DOCUMENT" &&
    action === "publish" &&
    !current.effectiveAt
  ) {
    throw errors.unprocessable(
      "LEGAL_EFFECTIVE_AT_REQUIRED",
      "Для публикации требуется effectiveAt",
    );
  }

  const now = new Date();
  const data = { status: toStatus, updatedByUserId: actor.userId };
  if (toStatus === "PUBLISHED")
    Object.assign(data, {
      publishedAt: now,
      publishedByUserId: actor.userId,
      archivedAt: null,
      archivedByUserId: null,
    });
  if (toStatus === "ARCHIVED")
    Object.assign(data, { archivedAt: now, archivedByUserId: actor.userId });
  if (toStatus === "DRAFT")
    Object.assign(data, {
      publishedAt: null,
      publishedByUserId: null,
      archivedAt: null,
      archivedByUserId: null,
    });

  if (entityType === "LEGAL_DOCUMENT" && action === "publish") {
    const published = await repo.findMany(
      "legalDocument",
      {
        where: {
          code: current.code,
          status: "PUBLISHED",
          id: { not: current.id },
        },
      },
      tx,
    );
    for (const old of published) {
      await repo.lockById("legalDocument", old.id, tx);
      const locked = await repo.findUnique(
        "legalDocument",
        { where: { id: old.id } },
        tx,
      );
      if (
        !locked ||
        locked.code !== current.code ||
        locked.status !== "PUBLISHED"
      )
        continue;
      await repo.transition(tx, "legalDocument", locked, {
        status: "ARCHIVED",
        archivedAt: now,
        archivedByUserId: actor.userId,
        updatedByUserId: actor.userId,
      });
      await writeWorkflowEvent(tx, {
        entityType,
        entityId: old.id,
        action: "ARCHIVED",
        fromStatus: old.status,
        toStatus: "ARCHIVED",
        actorUserId: actor.userId,
        comment: "Архивировано при публикации новой версии",
        metadata: {},
      });
      await outbox.recordDomainEvent(tx, "content.item.unpublished.v1", {
        itemId: old.id.toString(),
        itemType: entityType.toLowerCase(),
        status: "ARCHIVED",
      });
    }
  }

  const updated = await repo.transition(tx, resource.model, current, data);
  await writeWorkflowEvent(tx, {
    entityType: resource.entityType,
    entityId,
    action: workflowAction,
    fromStatus: current.status,
    toStatus,
    actorUserId: actor.userId,
    comment: comment?.trim() || null,
    metadata: {},
  });
  const eventAction =
    action === "publish"
      ? "published"
      : action === "archive"
        ? "unpublished"
        : "updated";
  await outbox.recordDomainEvent(tx, `content.item.${eventAction}.v1`, {
    itemId: entityId.toString(),
    itemType: resource.entityType.toLowerCase(),
    status: toStatus,
  });
  return updated;
}

async function transitionEntity(entityType, entityId, action, comment, actor) {
  return repo.transaction(async (tx) => {
    await lockWorkflowRows(tx, entityType, [entityId], action);
    return transitionEntityInTransaction(
      tx,
      entityType,
      entityId,
      action,
      comment,
      actor,
    );
  });
}

async function transitionEntities(
  entityType,
  entityIds,
  action,
  comment,
  actor,
) {
  const uniqueIds = [
    ...new Map(entityIds.map((value) => [String(value), value])).values(),
  ];
  if (!uniqueIds.length || uniqueIds.length > 200)
    throw errors.badRequest(
      "WORKFLOW_ENTITY_IDS_INVALID",
      "Для пакетной операции выберите от 1 до 200 материалов",
    );
  return repo.transaction(async (tx) => {
    await lockWorkflowRows(tx, entityType, uniqueIds, action);
    const updated = [];
    for (const entityId of uniqueIds) {
      updated.push(
        await transitionEntityInTransaction(
          tx,
          entityType,
          entityId,
          action,
          comment,
          actor,
        ),
      );
    }
    return updated;
  });
}

module.exports = {
  transitionEntity,
  transitionEntities,
  assertTransitionAllowed,
  writeWorkflowEvent,
  resources,
};
