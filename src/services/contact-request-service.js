const crypto = require("node:crypto");
const repo = require("../repositories/content-repository");
const { errors } = require("../errors/app-error");
const { verifyCaptcha } = require("../integrations/captcha-client");
const { assertAssignableUser } = require("../integrations/identity-client");
const outbox = require("./outbox-service");
const { only, string, id, enumValue, date } = require("../utils/validation");
const { hash, plainText } = require("../utils/content");
const occupations = require("./occupation-service");

const publicFields = {
  id: true,
  status: true,
  name: true,
  occupationId: true,
  occupation: true,
  topic: true,
  email: true,
  phone: true,
  whatsapp: true,
  telegram: true,
  message: true,
  source: true,
  createdAt: true,
  updatedAt: true,
  processedAt: true,
};
const normalizePhone = (value, field) => {
  const parsed = string(value, field, { max: 50, nullable: true });
  if (!parsed) return parsed;
  // Legacy Landing::submitSendRequest only removed non-digits. Keep that
  // business behaviour: phone fields are optional contact hints, not an
  // account identity which may reject the whole request.
  return parsed.replace(/\D/g, "");
};

function requestInput(input) {
  only(input, [
    "name",
    "occupationId",
    "occupation",
    "topic",
    "email",
    "phone",
    "whatsapp",
    "telegram",
    "message",
    "source",
    "captchaToken",
  ]);
  const email = string(input.email, "email", {
    required: true,
    max: 320,
  }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw errors.unprocessable("EMAIL_INVALID", "Некорректный email");
  const name = plainText(
    string(input.name, "name", { required: true, max: 192 }),
  ).trim();
  const message = plainText(
    string(input.message, "message", { required: true, max: 10000 }),
  ).trim();
  if (!name || !message)
    throw errors.unprocessable(
      "CONTACT_TEXT_INVALID",
      "Имя и сообщение не могут состоять из HTML",
    );
  const occupationId = id(input.occupationId, "occupationId", false);
  const occupation =
    input.occupation === undefined
      ? undefined
      : occupations.normalizeOccupationName(
          string(input.occupation, "occupation", {
            required: true,
            max: 200,
          }),
        );
  if ((!occupationId && !occupation) || (occupationId && occupation))
    throw errors.unprocessable(
      "OCCUPATION_REQUIRED",
      "Укажите occupationId либо новый род деятельности",
      [{ field: occupationId ? "occupation" : "occupationId" }],
    );
  return {
    data: {
      name,
      topic: plainText(
        string(input.topic, "topic", { max: 200, nullable: true }),
      ),
      email,
      phone: normalizePhone(input.phone, "phone"),
      whatsapp: normalizePhone(input.whatsapp, "whatsapp"),
      telegram: plainText(
        string(input.telegram, "telegram", { max: 100, nullable: true }),
      ),
      message,
      source: string(input.source ?? "web", "source", {
        max: 32,
        pattern: /^[a-z0-9_-]+$/,
      }),
    },
    occupation: { occupationId, occupation },
    captchaToken: input.captchaToken,
  };
}

async function createContactRequest(input, context) {
  if (
    input &&
    typeof input === "object" &&
    Object.prototype.hasOwnProperty.call(input, "userId")
  ) {
    throw errors.badRequest(
      "USER_ID_FORBIDDEN",
      "userId берётся только из access token",
    );
  }
  const parsed = requestInput(input);
  await verifyCaptcha(parsed.captchaToken, context.ip);
  if (!context.idempotencyKey || context.idempotencyKey.length > 200)
    throw errors.badRequest(
      "IDEMPOTENCY_KEY_REQUIRED",
      "Требуется Idempotency-Key",
    );
  const keyHash = hash(context.idempotencyKey);
  const requestHash = hash({
    ...parsed.data,
    occupationId: parsed.occupation.occupationId?.toString() ?? null,
    occupation: parsed.occupation.occupation ?? null,
    userId: context.actor?.userId?.toString() ?? null,
  });
  const existing = await repo.findUnique("idempotencyRecord", {
    where: { scope_keyHash: { scope: "contact-request", keyHash } },
  });
  if (existing) {
    if (existing.requestHash !== requestHash)
      throw errors.conflict(
        "IDEMPOTENCY_KEY_REUSED",
        "Idempotency-Key уже использован для другого запроса",
      );
    return {
      replay: true,
      statusCode: existing.statusCode,
      response: existing.responseBody,
    };
  }
  let result;
  try {
    result = await repo.transaction(
      async (tx) => {
        const occupation = await occupations.resolveContactOccupation(
          parsed.occupation,
          context.actor,
          tx,
        );
        const created = await repo.create(
          "contactRequest",
          {
            data: {
              ...parsed.data,
              ...occupation,
              userId: context.actor?.userId ?? null,
            },
          },
          tx,
        );
        await repo.create(
          "contactRequestEvent",
          {
            data: {
              contactRequestId: created.id,
              fromStatus: null,
              toStatus: "NEW",
              actorUserId: context.actor?.userId ?? null,
              note: null,
              metadata: { source: parsed.data.source },
            },
          },
          tx,
        );
        const response = {
          accepted: true,
          id: created.id.toString(),
          status: "NEW",
        };
        await repo.create(
          "idempotencyRecord",
          {
            data: {
              scope: "contact-request",
              keyHash,
              requestHash,
              statusCode: 202,
              responseBody: response,
              expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
            },
          },
          tx,
        );
        await outbox.record(tx, "notification.delivery", {
          channel: "email",
          recipient: { email: created.email },
          templateCode: "content.contact-request.created",
          locale: "ru",
          variables: {
            requestId: created.id.toString(),
            source: created.source,
          },
          correlationId: crypto.randomUUID(),
        });
        return { created, response };
      },
      { isolationLevel: "Serializable" },
    );
  } catch (error) {
    if (!["P2002", "P2034"].includes(error.code)) throw error;
    const replay = await repo.findUnique("idempotencyRecord", {
      where: { scope_keyHash: { scope: "contact-request", keyHash } },
    });
    if (replay && replay.requestHash === requestHash)
      return {
        replay: true,
        statusCode: replay.statusCode,
        response: replay.responseBody,
      };
    if (replay)
      throw errors.conflict(
        "IDEMPOTENCY_KEY_REUSED",
        "Idempotency-Key уже использован для другого запроса",
      );
    throw errors.conflict(
      "CONCURRENT_UPDATE_CONFLICT",
      "Повторите запрос с тем же Idempotency-Key",
    );
  }
  return { replay: false, statusCode: 202, response: result.response };
}

async function listOwnRequests(userId, pagination) {
  const where = { userId };
  const [items, total] = await Promise.all([
    repo.findMany("contactRequest", {
      where,
      select: publicFields,
      skip: pagination.skip,
      take: pagination.limit,
      orderBy: { createdAt: "desc" },
    }),
    repo.count("contactRequest", { where }),
  ]);
  return { items, total };
}

async function getOwnRequest(requestId, userId) {
  const item = await repo.findFirst("contactRequest", {
    where: { id: requestId, userId },
    select: publicFields,
  });
  if (!item)
    throw errors.notFound("CONTACT_REQUEST_NOT_FOUND", "Обращение не найдено");
  return item;
}

async function listContactRequestQueue(filters, pagination) {
  const where = {};
  if (filters.status)
    where.status = enumValue(filters.status, "status", [
      "NEW",
      "IN_PROGRESS",
      "RESOLVED",
      "REJECTED",
    ]);
  if (filters.assignee)
    where.assignedToUserId = id(filters.assignee, "assignee");
  if (filters.dateFrom || filters.dateTo)
    where.createdAt = {
      ...(filters.dateFrom ? { gte: date(filters.dateFrom, "dateFrom") } : {}),
      ...(filters.dateTo ? { lte: date(filters.dateTo, "dateTo") } : {}),
    };
  if (filters.q)
    where.OR = [
      { name: { contains: filters.q, mode: "insensitive" } },
      { email: { contains: filters.q, mode: "insensitive" } },
      { topic: { contains: filters.q, mode: "insensitive" } },
      { message: { contains: filters.q, mode: "insensitive" } },
    ];
  const [items, total] = await Promise.all([
    repo.findMany("contactRequest", {
      where,
      skip: pagination.skip,
      take: pagination.limit,
      orderBy: { [pagination.sort]: pagination.order },
    }),
    repo.count("contactRequest", { where }),
  ]);
  return { items, total };
}

async function getAdminRequest(requestId) {
  const item = await repo.findUnique("contactRequest", {
    where: { id: requestId },
  });
  if (!item)
    throw errors.notFound("CONTACT_REQUEST_NOT_FOUND", "Обращение не найдено");
  return item;
}

async function assignContactRequest(requestId, assigneeId, actor) {
  await assertAssignableUser(assigneeId);
  return repo.transaction(
    async (tx) => {
      const current = await repo.findUnique(
        "contactRequest",
        { where: { id: requestId } },
        tx,
      );
      if (!current)
        throw errors.notFound(
          "CONTACT_REQUEST_NOT_FOUND",
          "Обращение не найдено",
        );
      if (["RESOLVED", "REJECTED"].includes(current.status))
        throw errors.conflict(
          "REQUEST_ALREADY_PROCESSED",
          "Обращение уже обработано",
        );
      const updated = await repo.update(
        "contactRequest",
        {
          where: { id: requestId },
          data: { assignedToUserId: assigneeId, assignedAt: new Date() },
        },
        tx,
      );
      await repo.create(
        "contactRequestEvent",
        {
          data: {
            contactRequestId: requestId,
            fromStatus: current.status,
            toStatus: current.status,
            actorUserId: actor.userId,
            note: null,
            metadata: { action: "assigned", assigneeId: assigneeId.toString() },
          },
        },
        tx,
      );
      return updated;
    },
    { isolationLevel: "Serializable" },
  );
}

async function unassignContactRequest(requestId, actor) {
  return repo.transaction(async (tx) => {
    const current = await repo.findUnique(
      "contactRequest",
      { where: { id: requestId } },
      tx,
    );
    if (!current)
      throw errors.notFound(
        "CONTACT_REQUEST_NOT_FOUND",
        "Обращение не найдено",
      );
    if (current.status !== "NEW")
      throw errors.conflict(
        "REQUEST_UNASSIGN_FORBIDDEN",
        "Снять назначение можно только у нового обращения",
      );
    const updated = await repo.update(
      "contactRequest",
      {
        where: { id: requestId },
        data: { assignedToUserId: null, assignedAt: null },
      },
      tx,
    );
    await repo.create(
      "contactRequestEvent",
      {
        data: {
          contactRequestId: requestId,
          fromStatus: current.status,
          toStatus: current.status,
          actorUserId: actor.userId,
          note: null,
          metadata: { action: "unassigned" },
        },
      },
      tx,
    );
    return updated;
  });
}

const allowedTransitions = {
  NEW: ["IN_PROGRESS", "REJECTED"],
  IN_PROGRESS: ["RESOLVED", "REJECTED"],
};
async function transitionContactRequest(requestId, input, actor) {
  only(input, ["status", "note", "resolutionNote"]);
  const status = enumValue(
    input.status,
    "status",
    ["IN_PROGRESS", "RESOLVED", "REJECTED"],
    true,
  );
  const note = string(input.note, "note", { max: 5000, nullable: true });
  const resolutionNote = string(input.resolutionNote, "resolutionNote", {
    max: 10000,
    nullable: true,
  });
  return repo.transaction(
    async (tx) => {
      const current = await repo.findUnique(
        "contactRequest",
        { where: { id: requestId } },
        tx,
      );
      if (!current)
        throw errors.notFound(
          "CONTACT_REQUEST_NOT_FOUND",
          "Обращение не найдено",
        );
      if (!allowedTransitions[current.status]?.includes(status))
        throw errors.conflict(
          "CONTACT_REQUEST_TRANSITION_INVALID",
          `Переход ${current.status} -> ${status} запрещён`,
        );
      if (status === "IN_PROGRESS" && !current.assignedToUserId)
        throw errors.conflict(
          "ASSIGNEE_REQUIRED",
          "Сначала назначьте оператора",
        );
      const terminal = ["RESOLVED", "REJECTED"].includes(status);
      const updated = await repo.update(
        "contactRequest",
        {
          where: { id: requestId },
          data: {
            status,
            resolutionNote: terminal ? resolutionNote : undefined,
            processedByUserId: terminal ? actor.userId : null,
            processedAt: terminal ? new Date() : null,
          },
        },
        tx,
      );
      await repo.create(
        "contactRequestEvent",
        {
          data: {
            contactRequestId: requestId,
            fromStatus: current.status,
            toStatus: status,
            actorUserId: actor.userId,
            note,
            metadata: {},
          },
        },
        tx,
      );
      return updated;
    },
    { isolationLevel: "Serializable" },
  );
}

async function listContactRequestEvents(requestId) {
  await getAdminRequest(requestId);
  return repo.findMany("contactRequestEvent", {
    where: { contactRequestId: requestId },
    orderBy: { createdAt: "desc" },
  });
}

module.exports = {
  createContactRequest,
  listOwnRequests,
  getOwnRequest,
  listContactRequestQueue,
  getAdminRequest,
  assignContactRequest,
  unassignContactRequest,
  transitionContactRequest,
  listContactRequestEvents,
};
