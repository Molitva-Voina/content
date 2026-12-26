const { checkLandingPage } = require("./landing-access");
const repo = require("../repositories/content-repository");
const { errors } = require("../errors/app-error");
const { writeWorkflowEvent } = require("./workflow-service");
const outbox = require("./outbox-service");

async function versionedUpdate(
  model,
  id,
  expectedUpdatedAt,
  data,
  options = {},
) {
  if (!expectedUpdatedAt)
    throw errors.badRequest(
      "EXPECTED_UPDATED_AT_REQUIRED",
      "PATCH требует expectedUpdatedAt",
    );
  const expected = new Date(expectedUpdatedAt);
  if (Number.isNaN(expected.getTime()))
    throw errors.badRequest(
      "EXPECTED_UPDATED_AT_INVALID",
      "Некорректный expectedUpdatedAt",
    );
  return repo.transaction(async (tx) => {
    const exists = await repo.lockById(model, id, tx);
    if (!exists)
      throw errors.notFound(
        options.notFoundCode ?? "CONTENT_NOT_FOUND",
        "Объект не найден",
      );
    const current = await repo.findUnique(
      model,
      { where: { id }, include: options.include },
      tx,
    );
    if (!current)
      throw errors.notFound(
        options.notFoundCode ?? "CONTENT_NOT_FOUND",
        "Объект не найден",
      );
    if (model === "page") checkLandingPage(options.actor, current.slug);
    if (current.updatedAt.getTime() !== expected.getTime()) {
      const error = errors.conflict(
        "CONTENT_VERSION_CONFLICT",
        "Объект уже был изменён",
      );
      error.details = [{ actualUpdatedAt: current.updatedAt.toISOString() }];
      throw error;
    }
    if (
      current.status === "PUBLISHED" &&
      options.actor &&
      !options.actor.permissions.has("content.publish")
    ) {
      throw errors.forbidden(
        "PUBLISHED_EDIT_FORBIDDEN",
        "Изменять опубликованный материал может только publisher",
      );
    }
    if (options.assertCurrent) await options.assertCurrent(current);
    const updatedAt = new Date(
      Math.max(Date.now(), current.updatedAt.getTime() + 1),
    );
    const updated = await repo.update(
      model,
      { where: { id }, data: { ...data, updatedAt }, include: options.include },
      tx,
    );
    if (options.entityType)
      await writeWorkflowEvent(tx, {
        entityType: options.entityType,
        entityId: id,
        action: "UPDATED",
        fromStatus: current.status ?? null,
        toStatus: current.status ?? null,
        actorUserId: options.actor.userId,
        comment: null,
        metadata: {
          changedFields: Object.keys(data).filter(
            (field) => !field.endsWith("UserId"),
          ),
        },
      });
    if (options.entityType)
      await outbox.recordDomainEvent(tx, "content.item.updated.v1", {
        itemId: id.toString(),
        itemType: options.entityType.toLowerCase(),
        status: updated.status ?? null,
      });
    return updated;
  });
}

async function auditedCreate(model, data, entityType, actor, include) {
  return repo.transaction(async (tx) => {
    const created = await repo.create(model, { data, include }, tx);
    await writeWorkflowEvent(tx, {
      entityType,
      entityId: created.id,
      action: "CREATED",
      fromStatus: null,
      toStatus: created.status ?? null,
      actorUserId: actor.userId,
      comment: null,
      metadata: {},
    });
    return created;
  });
}

async function deleteDraft(model, id, options = {}) {
  const current = await repo.findUnique(model, {
    where: { id },
    include: options.include,
  });
  if (!current)
    throw errors.notFound(
      options.notFoundCode ?? "CONTENT_NOT_FOUND",
      "Объект не найден",
    );
  const allowedStatuses = options.allowedStatuses ?? ["DRAFT"];
  if (!allowedStatuses.includes(current.status))
    throw errors.conflict(
      "DELETE_STATE_INVALID",
      options.invalidStateMessage ?? "Удалить можно только черновик",
    );
  if (options.assert) await options.assert(current);
  if (options.entityType && options.actor) {
    await repo.transaction(async (tx) => {
      await writeWorkflowEvent(tx, {
        entityType: options.entityType,
        entityId: id,
        action: "UPDATED",
        fromStatus: current.status,
        toStatus: current.status,
        actorUserId: options.actor.userId,
        comment: "Черновик удалён",
        metadata: { operation: "deleted" },
      });
      await outbox.recordDomainEvent(tx, "content.item.deleted.v1", {
        itemId: id.toString(),
        itemType: options.entityType.toLowerCase(),
        status: current.status,
      });
      if (model === "page") {
        await repo.lockById(model, id, tx);
        const page = await repo.findUnique(
          model,
          { where: { id }, select: { slug: true, status: true } },
          tx,
        );
        if (!page || page.status !== current.status)
          throw errors.conflict(
            "CONTENT_VERSION_CONFLICT",
            "Страница изменилась",
          );
        checkLandingPage(options.actor, page.slug);
      }
      await repo.delete(model, { where: { id } }, tx);
    });
  } else {
    await repo.delete(model, { where: { id } });
  }
}

module.exports = { versionedUpdate, auditedCreate, deleteDraft };
