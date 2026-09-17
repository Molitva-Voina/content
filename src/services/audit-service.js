const repo = require("../repositories/content-repository");
const { id, date, enumValue } = require("../utils/validation");

async function listWorkflowEvents(filters, pagination) {
  const where = {};
  if (filters.entityType)
    where.entityType = enumValue(filters.entityType, "entityType", [
      "PRAYER_CATEGORY",
      "PRAYER_TEXT",
      "LIBRARY_BOOK",
      "PAGE",
      "LEGAL_DOCUMENT",
      "EMAIL_TEMPLATE",
      "ASSET",
    ]);
  if (filters.entityId) where.entityId = id(filters.entityId, "entityId");
  if (filters.actorUserId)
    where.actorUserId = id(filters.actorUserId, "actorUserId");
  if (filters.action)
    where.action = enumValue(filters.action, "action", [
      "CREATED",
      "UPDATED",
      "SUBMITTED",
      "APPROVED",
      "REJECTED",
      "PUBLISHED",
      "ARCHIVED",
      "RESTORED",
      "DELETED",
    ]);
  if (filters.dateFrom || filters.dateTo)
    where.createdAt = {
      ...(filters.dateFrom ? { gte: date(filters.dateFrom, "dateFrom") } : {}),
      ...(filters.dateTo ? { lte: date(filters.dateTo, "dateTo") } : {}),
    };
  const [items, total] = await Promise.all([
    repo.findMany("workflowEvent", {
      where,
      skip: pagination.skip,
      take: pagination.limit,
      orderBy: { createdAt: "desc" },
    }),
    repo.count("workflowEvent", { where }),
  ]);
  return { items, total };
}

async function getWorkflowEvent(eventId) {
  const event = await repo.findUnique("workflowEvent", {
    where: { id: eventId },
  });
  if (!event) {
    const { errors } = require("../errors/app-error");
    throw errors.notFound("WORKFLOW_EVENT_NOT_FOUND", "Событие не найдено");
  }
  return event;
}

module.exports = { listWorkflowEvents, getWorkflowEvent };
