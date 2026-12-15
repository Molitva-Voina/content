const crypto = require("node:crypto");
const repo = require("../repositories/content-repository");
const { errors } = require("../errors/app-error");
const { hash, sanitizeRichTextHtml } = require("../utils/content");
const { parseDocxPrayerTree } = require("./docx-prayer-parser");
const catalog = require("./prayer-catalog-service");

const JSON_MIME = "application/json";
const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const comparisonKey = (value) =>
  String(value)
    .normalize("NFC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()
    .replace(/ё/g, "е");

const cleanText = (value, field, max, required = true) => {
  if (typeof value !== "string")
    throw errors.badRequest(
      "VALIDATION_FAILED",
      `${field} должен быть строкой`,
    );
  const result = value.normalize("NFC").replace(/\r\n?/g, "\n").trim();
  if ((required && !result) || result.length > max)
    throw errors.badRequest("VALIDATION_FAILED", `Некорректная длина ${field}`);
  return result;
};

function detectFile(buffer, declaredMime) {
  if (!Buffer.isBuffer(buffer) || !buffer.length)
    throw errors.badRequest("PRAYER_IMPORT_FILE_EMPTY", "Файл импорта пуст");
  if (buffer.length > 16 * 1024 * 1024)
    throw errors.badRequest(
      "PAYLOAD_TOO_LARGE",
      "Файл импорта превышает 16 МБ",
    );
  const first = buffer
    .subarray(0, 128)
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .trimStart()[0];
  const actualMime =
    first === "{" || first === "["
      ? JSON_MIME
      : buffer.length >= 4 && buffer.readUInt32LE(0) === 0x04034b50
        ? DOCX_MIME
        : null;
  if (!actualMime)
    throw (
      errors.unsupportedMediaType?.(
        "MEDIA_TYPE_UNSUPPORTED",
        "Поддерживаются только JSON и DOCX",
      ) ??
      errors.badRequest(
        "MEDIA_TYPE_UNSUPPORTED",
        "Поддерживаются только JSON и DOCX",
      )
    );
  if (
    declaredMime &&
    ![actualMime, "application/octet-stream"].includes(declaredMime)
  )
    throw errors.badRequest(
      "PRAYER_IMPORT_MIME_MISMATCH",
      `Заявленный MIME ${declaredMime} не соответствует содержимому ${actualMime}`,
    );
  return actualMime;
}

function parseJson(buffer) {
  try {
    return JSON.parse(buffer.toString("utf8").replace(/^\uFEFF/, ""));
  } catch {
    throw errors.badRequest(
      "PRAYER_IMPORT_JSON_INVALID",
      "Файл содержит некорректный JSON",
    );
  }
}

function normalizeTree(dataset) {
  if (!dataset || typeof dataset !== "object" || Array.isArray(dataset))
    throw errors.badRequest(
      "PRAYER_IMPORT_DATASET_INVALID",
      "Dataset должен быть объектом",
    );
  if (!Array.isArray(dataset.categories) || !dataset.categories.length)
    throw errors.badRequest(
      "PRAYER_IMPORT_CATEGORIES_INVALID",
      "Dataset должен содержать categories",
    );
  const categories = [];
  const prayers = [];
  const slugs = new Set();
  let itemCount = 0;

  const walk = (items, parentKey = null, parentPath = "") => {
    if (!Array.isArray(items))
      throw errors.badRequest(
        "PRAYER_IMPORT_CATEGORIES_INVALID",
        "categories должен быть массивом",
      );
    items.forEach((raw, index) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw))
        throw errors.badRequest(
          "PRAYER_IMPORT_CATEGORY_INVALID",
          "Категория должна быть объектом",
        );
      itemCount += 1;
      if (itemCount > 2000)
        throw errors.badRequest(
          "PRAYER_IMPORT_TOO_MANY_ITEMS",
          "В одном файле допускается не более 2000 элементов",
        );
      const name = cleanText(raw.name, "category.name", 150);
      const slug = cleanText(raw.slug, "category.slug", 160).toLowerCase();
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))
        throw errors.badRequest(
          "VALIDATION_FAILED",
          `Некорректный slug категории ${slug}`,
        );
      if (slugs.has(slug))
        throw errors.badRequest(
          "PRAYER_IMPORT_CATEGORY_DUPLICATE",
          `Категория ${slug} повторяется в файле`,
        );
      slugs.add(slug);
      const path = parentPath ? `${parentPath}/${slug}` : slug;
      const sourceItemId = `category:${path}`;
      categories.push({
        sourceItemId,
        parentKey,
        name,
        slug,
        description:
          raw.description === undefined
            ? null
            : cleanText(raw.description, "category.description", 10000, false),
        sortOrder:
          Number.isInteger(raw.sortOrder) && raw.sortOrder >= 0
            ? raw.sortOrder
            : (index + 1) * 10,
      });
      if (raw.prayers !== undefined && !Array.isArray(raw.prayers))
        throw errors.badRequest(
          "PRAYER_IMPORT_PRAYERS_INVALID",
          "prayers должен быть массивом",
        );
      (raw.prayers ?? []).forEach((prayer, prayerIndex) => {
        itemCount += 1;
        if (itemCount > 2000)
          throw errors.badRequest(
            "PRAYER_IMPORT_TOO_MANY_ITEMS",
            "В одном файле допускается не более 2000 элементов",
          );
        if (!prayer || typeof prayer !== "object" || Array.isArray(prayer))
          throw errors.badRequest(
            "PRAYER_IMPORT_PRAYER_INVALID",
            "Молитва должна быть объектом",
          );
        const prayerName = cleanText(prayer.name, "prayer.name", 200);
        const body = cleanText(prayer.body, "prayer.body", 200000);
        const explicitId =
          prayer.sourceItemId === undefined
            ? null
            : cleanText(prayer.sourceItemId, "sourceItemId", 300);
        const sourcePrayerId =
          explicitId ?? `prayer:${path}:${prayerIndex + 1}`;
        prayers.push({
          sourceItemId: sourcePrayerId,
          categoryKey: sourceItemId,
          name: prayerName,
          body,
          bodyHtml:
            prayer.bodyHtml === undefined || prayer.bodyHtml === null
              ? null
              : sanitizeRichTextHtml(
                  cleanText(prayer.bodyHtml, "prayer.bodyHtml", 500000),
                ),
          sortOrder:
            Number.isInteger(prayer.sortOrder) && prayer.sortOrder >= 0
              ? prayer.sortOrder
              : (prayerIndex + 1) * 10,
          normalizedKey:
            `${comparisonKey(path)}/${comparisonKey(prayerName)}/${sourcePrayerId}`.slice(
              0,
              500,
            ),
        });
      });
      walk(raw.categories ?? [], sourceItemId, path);
    });
  };
  walk(dataset.categories);
  if (!prayers.length)
    throw errors.badRequest(
      "PRAYER_IMPORT_ITEMS_INVALID",
      "Файл не содержит молитв",
    );
  return { categories, prayers };
}

function replay(run) {
  if (run.status === "RUNNING")
    throw errors.conflict(
      "PRAYER_IMPORT_IN_PROGRESS",
      "Импорт с этим ключом уже выполняется",
    );
  if (run.status === "FAILED")
    throw errors.conflict(
      "PRAYER_IMPORT_PREVIOUSLY_FAILED",
      "Предыдущий запуск завершился ошибкой",
    );
  return {
    importRunId: run.id,
    replay: true,
    ...run.summary,
    report: run.report,
  };
}

async function importTree(dataset, metadata, actor) {
  const normalized = normalizeTree(dataset);
  if (metadata.mode && !["create", "upsert"].includes(metadata.mode))
    throw errors.badRequest(
      "VALIDATION_FAILED",
      "mode должен быть create или upsert",
    );
  if (
    metadata.publicationPolicy &&
    !["DRAFT", "PUBLISHED"].includes(metadata.publicationPolicy)
  )
    throw errors.badRequest(
      "VALIDATION_FAILED",
      "publicationPolicy должен быть DRAFT или PUBLISHED",
    );
  const mode = metadata.mode === "upsert" ? "upsert" : "create";
  const publicationPolicy =
    metadata.publicationPolicy === "PUBLISHED" ? "PUBLISHED" : "DRAFT";
  const dryRun = metadata.dryRun === true;
  const requestHash = hash({
    sourceKey: metadata.sourceKey,
    sourceChecksum: metadata.sourceChecksum,
    mode,
    publicationPolicy,
    dryRun,
    normalized,
  });
  const idempotencyKeyHash = hash(
    metadata.idempotencyKey ?? `${metadata.sourceKey}:${requestHash}`,
  );
  const existingRun = await repo.findUnique("prayerImportRun", {
    where: { idempotencyKeyHash },
  });
  if (existingRun) {
    if (existingRun.requestHash !== requestHash)
      throw errors.conflict(
        "IDEMPOTENCY_KEY_REUSED",
        "Ключ импорта использован для другого файла",
      );
    return replay(existingRun);
  }
  const run = await repo.create("prayerImportRun", {
    data: {
      sourceKey: metadata.sourceKey,
      sourceFilename: metadata.sourceFilename,
      sourceChecksum: metadata.sourceChecksum,
      idempotencyKeyHash,
      requestHash,
      importerVersion: "3",
      mode,
      publicationPolicy,
      dryRun,
      status: "RUNNING",
      createdByUserId: actor.userId,
    },
  });
  const report = [];
  try {
    const result = await repo.transaction(
      async (tx) => {
        const categoryIds = new Map();
        let categoriesCreated = 0;
        let categoriesUpdated = 0;
        let prayersCreated = 0;
        let prayersUpdated = 0;
        let prayersSkipped = 0;
        const publication =
          publicationPolicy === "PUBLISHED"
            ? {
                status: "PUBLISHED",
                publishedAt: new Date(),
                publishedByUserId: actor.userId,
              }
            : { status: "DRAFT" };

        for (const category of normalized.categories) {
          const parentId = category.parentKey
            ? categoryIds.get(category.parentKey)
            : null;
          const existing = await repo.findUnique(
            "prayerCategory",
            { where: { slug: category.slug } },
            tx,
          );
          if (dryRun) {
            categoryIds.set(category.sourceItemId, existing?.id ?? null);
            if (existing && mode === "upsert") categoriesUpdated += 1;
            else if (!existing) categoriesCreated += 1;
          } else if (existing) {
            categoryIds.set(category.sourceItemId, existing.id);
            if (mode === "upsert") {
              await repo.update(
                "prayerCategory",
                {
                  where: { id: existing.id },
                  data: {
                    parentId,
                    name: category.name,
                    description: category.description,
                    sortOrder: category.sortOrder,
                    ...publication,
                    updatedByUserId: actor.userId,
                  },
                },
                tx,
              );
              categoriesUpdated += 1;
            }
          } else {
            const created = await repo.create(
              "prayerCategory",
              {
                data: {
                  parentId,
                  name: category.name,
                  slug: category.slug,
                  description: category.description,
                  sortOrder: category.sortOrder,
                  ...publication,
                  createdByUserId: actor.userId,
                },
              },
              tx,
            );
            categoryIds.set(category.sourceItemId, created.id);
            categoriesCreated += 1;
          }
          report.push({
            type: "category",
            sourceItemId: category.sourceItemId,
            action: existing
              ? mode === "upsert"
                ? "updated"
                : "skipped"
              : "created",
          });
        }

        for (const prayer of normalized.prayers) {
          const categoryId = categoryIds.get(prayer.categoryKey);
          const existing = await repo.findFirst(
            "prayerText",
            {
              where: {
                importSourceKey: metadata.sourceKey,
                OR: [
                  { importSourceItemId: prayer.sourceItemId },
                  { importNormalizedKey: prayer.normalizedKey },
                ],
              },
            },
            tx,
          );
          let action;
          if (existing && mode === "create") {
            action = "skipped";
            prayersSkipped += 1;
          } else if (dryRun) {
            action = existing ? "updated" : "created";
            if (existing) prayersUpdated += 1;
            else prayersCreated += 1;
          } else {
            const data = {
              categoryId,
              name: prayer.name,
              body: prayer.body,
              bodyHtml: prayer.bodyHtml,
              sortOrder: prayer.sortOrder,
              ...publication,
              importSourceKey: metadata.sourceKey,
              importSourceItemId: prayer.sourceItemId,
              importNormalizedKey: prayer.normalizedKey,
              importRunId: run.id,
            };
            if (existing) {
              await repo.update(
                "prayerText",
                {
                  where: { id: existing.id },
                  data: { ...data, updatedByUserId: actor.userId },
                },
                tx,
              );
              action = "updated";
              prayersUpdated += 1;
            } else {
              await repo.create(
                "prayerText",
                { data: { ...data, createdByUserId: actor.userId } },
                tx,
              );
              action = "created";
              prayersCreated += 1;
            }
          }
          report.push({
            type: "prayer",
            sourceItemId: prayer.sourceItemId,
            action,
          });
        }
        const summary = {
          categoriesCreated,
          categoriesUpdated,
          prayersCreated,
          prayersUpdated,
          prayersSkipped,
          total: normalized.categories.length + normalized.prayers.length,
        };
        await repo.update(
          "prayerImportRun",
          {
            where: { id: run.id },
            data: {
              status: "COMPLETED",
              summary,
              report,
              completedAt: new Date(),
            },
          },
          tx,
        );
        return summary;
      },
      { isolationLevel: "Serializable" },
    );
    return {
      importRunId: run.id,
      replay: false,
      dryRun,
      actualMime: metadata.actualMime,
      sourceChecksum: metadata.sourceChecksum,
      ...result,
      report,
    };
  } catch (error) {
    try {
      await repo.update("prayerImportRun", {
        where: { id: run.id },
        data: {
          status: "FAILED",
          failure: {
            code: error.code ?? "PRAYER_IMPORT_FAILED",
            message: String(error.message).slice(0, 1000),
          },
          report,
          completedAt: new Date(),
        },
      });
    } catch {
      // The original error remains authoritative.
    }
    error.importRunId = run.id;
    throw error;
  }
}

async function importFile(buffer, options, actor) {
  const actualMime = detectFile(buffer, options.declaredMime);
  const sourceChecksum = crypto
    .createHash("sha256")
    .update(buffer)
    .digest("hex");
  const dataset =
    actualMime === JSON_MIME ? parseJson(buffer) : parseDocxPrayerTree(buffer);
  const parameters = {};
  for (const field of ["dryRun", "mode", "publicationPolicy"]) {
    const query = options[field];
    const body = dataset?.[field];
    if (query !== undefined && body !== undefined && query !== body)
      throw errors.badRequest(
        "PRAYER_IMPORT_OPTIONS_CONFLICT",
        `Параметр ${field} различается в запросе и файле`,
      );
    parameters[field] = query ?? body;
  }
  if (parameters.dryRun !== undefined && typeof parameters.dryRun !== "boolean")
    throw errors.badRequest("VALIDATION_FAILED", "dryRun должен быть boolean");
  const sourceFilename = cleanText(
    options.sourceFilename ??
      dataset?.sourceFilename ??
      (actualMime === JSON_MIME ? "import.json" : "import.docx"),
    "sourceFilename",
    255,
  );
  const sourceKey = cleanText(
    options.sourceKey ?? dataset?.sourceKey ?? `sha256:${sourceChecksum}`,
    "sourceKey",
    200,
  );
  const metadata = { ...parameters, sourceFilename, sourceKey, sourceChecksum };
  if (dataset?.planVersion === 1)
    return require("./prayer-plan-service").importPlan(
      dataset,
      { ...metadata, idempotencyKey: options.idempotencyKey },
      actor,
    );
  if (dataset?.categoryId && Array.isArray(dataset.items)) {
    return catalog.importPrayers(
      { ...dataset, ...metadata },
      actor,
      options.idempotencyKey,
    );
  }
  return importTree(dataset, { ...options, ...metadata, actualMime }, actor);
}

module.exports = {
  JSON_MIME,
  DOCX_MIME,
  detectFile,
  normalizeTree,
  importFile,
  importTree,
};
