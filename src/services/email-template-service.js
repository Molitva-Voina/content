const repo = require("../repositories/content-repository");
const settings = require("../config/settings");
const { errors } = require("../errors/app-error");
const { writeWorkflowEvent } = require("./workflow-service");
const outbox = require("./outbox-service");
const { only, string, boolean } = require("../utils/validation");
const telemetry = require("./telemetry-service");

const codePattern = /^[a-z][a-z0-9_.-]{1,79}$/;
const escapeHtml = (value) =>
  String(value).replace(
    /[&<>'"]/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[
        char
      ],
  );
const clean = (data) =>
  Object.fromEntries(
    Object.entries(data).filter(([, value]) => value !== undefined),
  );

function variables(value, required = false) {
  if (value === undefined && !required) return undefined;
  if (
    !Array.isArray(value) ||
    value.some(
      (item) =>
        typeof item !== "string" ||
        !/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/.test(item),
    ) ||
    new Set(value).size !== value.length
  ) {
    throw errors.unprocessable(
      "TEMPLATE_VARIABLES_INVALID",
      "allowedVariables должен быть массивом уникальных имён",
    );
  }
  return value;
}

function variableSchema(value, allowed, required = false) {
  if (value === undefined && !required) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw errors.unprocessable(
      "TEMPLATE_VARIABLE_SCHEMA_INVALID",
      "variableSchema должен быть объектом",
    );
  const unknown = Object.keys(value).filter((name) => !allowed.includes(name));
  for (const rule of Object.values(value)) {
    if (
      !rule ||
      typeof rule !== "object" ||
      Array.isArray(rule) ||
      !["string", "number", "boolean"].includes(rule.type) ||
      Object.keys(rule).some(
        (name) => !["type", "maxLength", "format"].includes(name),
      ) ||
      (rule.maxLength !== undefined &&
        (!Number.isInteger(rule.maxLength) || rule.maxLength < 1)) ||
      (rule.format !== undefined && !["url", "email"].includes(rule.format))
    )
      throw errors.unprocessable(
        "TEMPLATE_VARIABLE_SCHEMA_INVALID",
        "Некорректное правило variableSchema",
      );
  }
  if (unknown.length)
    throw errors.unprocessable(
      "TEMPLATE_VARIABLE_SCHEMA_INVALID",
      `Схема содержит неизвестную переменную ${unknown[0]}`,
    );
  return value;
}

function inputDto(input, patch = false) {
  only(input, [
    "code",
    "locale",
    "name",
    "subject",
    "bodyHtml",
    "bodyText",
    "allowedVariables",
    "variableSchema",
    "isActive",
    ...(patch ? ["expectedUpdatedAt"] : []),
  ]);
  const allowedVariables = variables(input.allowedVariables, !patch);
  return clean({
    code: string(input.code, "code", {
      required: !patch,
      max: 80,
      pattern: codePattern,
    }),
    locale: string(input.locale ?? (patch ? undefined : "ru"), "locale", {
      required: !patch,
      max: 16,
      pattern: /^[a-z]{2}(-[A-Z]{2})?$/,
    }),
    name: string(input.name, "name", { required: !patch, max: 150 }),
    subject: string(input.subject, "subject", { required: !patch, max: 300 }),
    bodyHtml: string(input.bodyHtml, "bodyHtml", {
      required: !patch,
      max: 500000,
      trim: false,
    }),
    bodyText: string(input.bodyText, "bodyText", {
      max: 500000,
      nullable: true,
      trim: false,
    }),
    allowedVariables,
    variableSchema: variableSchema(
      input.variableSchema,
      allowedVariables ?? Object.keys(input.variableSchema ?? {}),
      !patch && input.variableSchema !== undefined,
    ),
    isActive: boolean(input.isActive, "isActive"),
  });
}

function validateTemplateSyntax(template) {
  const parts = [template.subject, template.bodyHtml, template.bodyText ?? ""];
  for (const text of parts) {
    if (
      /{{{?|}}}?/.test(text.replace(/{{\s*[A-Za-z_][A-Za-z0-9_.-]*\s*}}/g, ""))
    ) {
      throw errors.unprocessable(
        "TEMPLATE_SYNTAX_INVALID",
        "Поддерживаются только выражения {{variable}}",
      );
    }
    const used = [
      ...text.matchAll(/{{\s*([A-Za-z_][A-Za-z0-9_.-]*)\s*}}/g),
    ].map((match) => match[1]);
    const unknown = used.filter(
      (name) => !template.allowedVariables.includes(name),
    );
    if (unknown.length)
      throw errors.unprocessable(
        "TEMPLATE_VARIABLE_UNKNOWN",
        `Переменная ${unknown[0]} не разрешена`,
      );
  }
}

function render(template, supplied) {
  if (!supplied || typeof supplied !== "object" || Array.isArray(supplied))
    throw errors.unprocessable(
      "TEMPLATE_VALUES_INVALID",
      "variables должен быть объектом",
    );
  const unknown = Object.keys(supplied).filter(
    (name) => !template.allowedVariables.includes(name),
  );
  const missing = template.allowedVariables.filter(
    (name) => supplied[name] === undefined || supplied[name] === null,
  );
  if (unknown.length)
    throw errors.unprocessable(
      "TEMPLATE_VARIABLE_UNKNOWN",
      `Переменная ${unknown[0]} не разрешена`,
    );
  if (missing.length)
    throw errors.unprocessable(
      "TEMPLATE_VARIABLE_MISSING",
      `Отсутствует переменная ${missing[0]}`,
    );
  if (Buffer.byteLength(JSON.stringify(supplied), "utf8") > 64 * 1024)
    throw errors.tooLarge("variables превышает 64 KiB");
  const schema = template.variableSchema ?? {};
  for (const name of template.allowedVariables) {
    const value = supplied[name];
    const rule = schema[name] ?? { type: "string", maxLength: 10000 };
    if (typeof value !== rule.type)
      throw errors.unprocessable(
        "TEMPLATE_VARIABLE_TYPE_INVALID",
        `Некорректный тип переменной ${name}`,
      );
    if (rule.maxLength && String(value).length > rule.maxLength)
      throw errors.unprocessable(
        "TEMPLATE_VARIABLE_TOO_LONG",
        `Переменная ${name} превышает допустимую длину`,
      );
    if (
      (rule.format === "url" || /url$/i.test(name)) &&
      !/^https:\/\//i.test(value)
    )
      throw errors.unprocessable(
        "TEMPLATE_VARIABLE_URL_INVALID",
        `Переменная ${name} должна быть HTTPS URL`,
      );
    if (
      rule.format === "email" &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value))
    )
      throw errors.unprocessable(
        "TEMPLATE_VARIABLE_EMAIL_INVALID",
        `Переменная ${name} должна быть email`,
      );
  }
  const replace = (text, html = false) =>
    text == null
      ? null
      : text.replace(/{{\s*([A-Za-z_][A-Za-z0-9_.-]*)\s*}}/g, (_, name) =>
          html ? escapeHtml(supplied[name]) : String(supplied[name]),
        );
  const subject = replace(template.subject);
  if (/[\r\n]/.test(subject))
    throw errors.unprocessable(
      "TEMPLATE_SUBJECT_INVALID",
      "Отрендеренный subject содержит перенос строки",
    );
  return {
    subject,
    bodyHtml: replace(template.bodyHtml, true),
    bodyText: replace(template.bodyText),
  };
}

async function getActiveTemplateByCode(code, locale = "ru") {
  const template = await repo.findFirst("emailTemplate", {
    where: { code, locale, isActive: true },
  });
  if (!template)
    throw errors.notFound(
      "EMAIL_TEMPLATE_NOT_FOUND",
      "Активный шаблон не найден",
    );
  return template;
}

async function listTemplates(filters, pagination) {
  const where = {};
  if (filters.isActive !== undefined) {
    if (!["true", "false"].includes(String(filters.isActive)))
      throw errors.badRequest(
        "FILTER_INVALID",
        "isActive должен быть true или false",
      );
    where.isActive = String(filters.isActive) === "true";
  }
  const [items, total] = await Promise.all([
    repo.findMany("emailTemplate", {
      where,
      skip: pagination.skip,
      take: pagination.limit,
      orderBy: { [pagination.sort]: pagination.order },
    }),
    repo.count("emailTemplate", { where }),
  ]);
  return { items, total };
}

async function getTemplate(templateId) {
  const template = await repo.findUnique("emailTemplate", {
    where: { id: templateId },
  });
  if (!template)
    throw errors.notFound("EMAIL_TEMPLATE_NOT_FOUND", "Шаблон не найден");
  return template;
}

async function createEmailTemplate(input, actor) {
  const data = {
    ...inputDto(input),
    variableSchema: input.variableSchema ?? {},
    isActive: input.isActive ?? true,
  };
  validateTemplateSyntax(data);
  return repo.transaction(async (tx) => {
    const created = await repo.create(
      "emailTemplate",
      { data: { ...data, createdByUserId: actor.userId } },
      tx,
    );
    await writeWorkflowEvent(tx, {
      entityType: "EMAIL_TEMPLATE",
      entityId: created.id,
      action: "CREATED",
      fromStatus: null,
      toStatus: null,
      actorUserId: actor.userId,
      comment: null,
      metadata: {},
    });
    return created;
  });
}

async function updateEmailTemplate(templateId, input, actor) {
  const current = await getTemplate(templateId);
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
      "Шаблон уже был изменён",
    );
    error.details = [{ actualUpdatedAt: current.updatedAt.toISOString() }];
    throw error;
  }
  const data = inputDto(input, true);
  if (data.allowedVariables && data.variableSchema === undefined)
    data.variableSchema = Object.fromEntries(
      data.allowedVariables.map((name) => [
        name,
        { type: "string", maxLength: 10000 },
      ]),
    );
  if (data.variableSchema)
    variableSchema(
      data.variableSchema,
      data.allowedVariables ?? current.allowedVariables,
      true,
    );
  data.version = current.version + 1;
  validateTemplateSyntax({ ...current, ...data });
  return repo.transaction(async (tx) => {
    const changed = await repo.updateMany(
      "emailTemplate",
      {
        where: { id: templateId, updatedAt: expected },
        data: { ...data, updatedByUserId: actor.userId },
      },
      tx,
    );
    if (changed.count !== 1)
      throw errors.conflict(
        "CONTENT_VERSION_CONFLICT",
        "Шаблон уже был изменён",
      );
    const updated = await repo.findUnique(
      "emailTemplate",
      { where: { id: templateId } },
      tx,
    );
    await writeWorkflowEvent(tx, {
      entityType: "EMAIL_TEMPLATE",
      entityId: templateId,
      action: "UPDATED",
      fromStatus: null,
      toStatus: null,
      actorUserId: actor.userId,
      comment: null,
      metadata: { changedFields: Object.keys(data) },
    });
    return updated;
  });
}

async function renderEmailTemplate(code, input) {
  const startedAt = Date.now();
  const locale = string(input.locale ?? "ru", "locale", {
    required: true,
    max: 16,
    pattern: /^[a-z]{2}(-[A-Z]{2})?$/,
  });
  if (
    input.expectedVersion !== undefined &&
    (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1)
  )
    throw errors.badRequest(
      "TEMPLATE_VERSION_INVALID",
      "expectedVersion должен быть положительным целым числом",
    );
  const template = await getActiveTemplateByCode(code, locale);
  if (
    input.expectedVersion !== undefined &&
    input.expectedVersion !== template.version
  )
    throw errors.conflict(
      "TEMPLATE_VERSION_CONFLICT",
      "Версия шаблона не совпадает с ожидаемой",
    );
  try {
    const content = render(template, input.variables);
    telemetry.observe("template_render", Date.now() - startedAt, true, {
      template_code: template.code,
      template_version: template.version,
    });
    return {
      subject: content.subject,
      html: content.bodyHtml,
      text: content.bodyText,
      version: template.version,
    };
  } catch (error) {
    telemetry.observe("template_render", Date.now() - startedAt, false, {
      template_code: template.code,
      template_version: template.version,
    });
    throw error;
  }
}
async function previewTemplate(templateId, supplied) {
  const template = await getTemplate(templateId);
  return { ...render(template, supplied), version: template.version };
}

async function sendTemplateTest(templateId, recipient, supplied, actor) {
  const email = string(recipient, "recipient", {
    required: true,
    max: 320,
  }).toLowerCase();
  const domain = email.split("@")[1];
  if (
    !domain ||
    !settings.integrations.emailTestAllowedDomains.includes(domain)
  )
    throw errors.forbidden(
      "TEST_RECIPIENT_FORBIDDEN",
      "Адрес не входит в allowlist",
    );
  const template = await getTemplate(templateId);
  render(template, supplied);
  const event = await repo.transaction((tx) =>
    outbox.record(tx, "notification.delivery", {
      channel: "email",
      recipient: { email },
      templateCode: template.code,
      locale: template.locale,
      variables: supplied,
      expectedTemplateVersion: template.version,
      correlationId: `template-test-${templateId}-${actor.userId}`,
    }),
  );
  return { accepted: true, outboxId: event.id.toString() };
}

async function deleteEmailTemplate(templateId, actor) {
  await getTemplate(templateId);
  await repo.transaction(async (tx) => {
    await writeWorkflowEvent(tx, {
      entityType: "EMAIL_TEMPLATE",
      entityId: templateId,
      action: "UPDATED",
      fromStatus: null,
      toStatus: null,
      actorUserId: actor.userId,
      comment: "Шаблон удалён",
      metadata: { operation: "deleted" },
    });
    await repo.delete("emailTemplate", { where: { id: templateId } }, tx);
  });
}

module.exports = {
  getActiveTemplateByCode,
  listTemplates,
  getTemplate,
  createEmailTemplate,
  updateEmailTemplate,
  renderEmailTemplate,
  previewTemplate,
  sendTemplateTest,
  deleteEmailTemplate,
  render,
  validateTemplateSyntax,
};
