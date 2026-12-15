const { errors } = require("../errors/app-error");
const { string, integer, only, id } = require("../utils/validation");
const { sanitizeRichTextHtml } = require("../utils/content");
const prayerInput = (input, patch = false) => {
  only(input, [
    "categoryId",
    "name",
    "body",
    "bodyHtml",
    "sortOrder",
    ...(patch ? ["expectedUpdatedAt"] : []),
  ]);
  return {
    categoryId:
      input.categoryId === undefined
        ? undefined
        : id(input.categoryId, "categoryId"),
    name: string(input.name, "name", { required: !patch, max: 200 }),
    body: string(input.body, "body", { required: !patch, max: 200000 }),
    bodyHtml:
      input.bodyHtml === undefined
        ? undefined
        : sanitizeRichTextHtml(
            string(input.bodyHtml, "bodyHtml", {
              required: !patch,
              max: 500000,
              trim: false,
              nullable: true,
            }),
          ),
    sortOrder: integer(input.sortOrder, "sortOrder", { min: 0 }),
  };
};
const clean = (data) =>
  Object.fromEntries(
    Object.entries(data).filter(([, value]) => value !== undefined),
  );

const normalizeImportName = (value) =>
  String(value)
    .normalize("NFKC")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const comparisonKey = (value) =>
  normalizeImportName(value).toLocaleLowerCase("ru-RU").replace(/ё/g, "е");

const normalizeImportBody = (value) =>
  String(value)
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map((line) => line.replace(/[\t ]+$/g, ""))
    .join("\n")
    .trim();

function normalizeImportRow(item, index, categoryId) {
  return clean(
    prayerInput({
      categoryId,
      name: normalizeImportName(
        string(item.name, `items[${index}].name`, {
          required: true,
          max: 200,
        }),
      ),
      body: normalizeImportBody(
        string(item.body, `items[${index}].body`, {
          required: true,
          max: 200000,
          trim: false,
        }),
      ),
      bodyHtml: item.bodyHtml,
      sortOrder: item.sortOrder,
    }),
  );
}

function normalizeRequest(input) {
  only(input, [
    "categoryId",
    "items",
    "sourceFilename",
    "sourceKey",
    "sourceChecksum",
    "importRunId",
    "dryRun",
    "mode",
    "publicationPolicy",
  ]);
  const categoryId = id(input.categoryId, "categoryId");
  const sourceFilename = string(input.sourceFilename, "sourceFilename", {
    max: 255,
  });
  const sourceKey = string(
    input.sourceKey ??
      (sourceFilename ? `file:${sourceFilename}` : `category:${categoryId}`),
    "sourceKey",
    { required: true, max: 200 },
  );
  const sourceChecksum = string(input.sourceChecksum, "sourceChecksum", {
    max: 64,
    pattern: /^[a-f0-9]{64}$/i,
  });
  const mode = string(input.mode ?? "create", "mode", {
    required: true,
    max: 20,
    pattern: /^(create|upsert)$/,
  });
  const publicationPolicy = string(
    input.publicationPolicy ?? "DRAFT",
    "publicationPolicy",
    { required: true, max: 20, pattern: /^(DRAFT|PUBLISHED)$/ },
  );
  if (input.dryRun !== undefined && typeof input.dryRun !== "boolean")
    throw errors.badRequest("VALIDATION_FAILED", "dryRun должен быть boolean");
  const dryRun = input.dryRun === true;
  const sourceKind = sourceFilename?.toLowerCase().endsWith(".json")
    ? "json"
    : "docx";
  if (
    !Array.isArray(input.items) ||
    !input.items.length ||
    input.items.length > 200
  )
    throw errors.badRequest(
      "PRAYER_IMPORT_ITEMS_INVALID",
      "items должен содержать от 1 до 200 молитв",
    );

  const report = [];
  const normalized = [];
  input.items.forEach((item, index) => {
    try {
      only(
        item,
        ["name", "body", "bodyHtml", "sortOrder", "sourceItemId"],
        `items[${index}]`,
      );
      const sourceItemId = string(
        item.sourceItemId,
        `items[${index}].sourceItemId`,
        {
          max: 300,
        },
      );
      const data = normalizeImportRow(item, index, categoryId);
      normalized.push({ index, sourceItemId, data });
    } catch (error) {
      report.push({
        index,
        sourceItemId: item?.sourceItemId ?? null,
        action: "rejected",
        reason: error?.message ?? "Некорректная строка импорта",
        code: error?.code ?? "VALIDATION_FAILED",
      });
    }
  });
  const totalTextSize = normalized.reduce(
    (sum, item) =>
      sum +
      item.data.name.length +
      item.data.body.length +
      (item.data.bodyHtml?.length ?? 0),
    0,
  );
  if (totalTextSize > 2000000)
    throw errors.tooLarge(
      "Суммарный объём импортируемых молитв превышает 2 МБ",
    );

  return {
    categoryId,
    sourceFilename,
    sourceKey,
    sourceChecksum,
    mode,
    publicationPolicy,
    dryRun,
    sourceKind,
    normalized,
    report,
  };
}

// Keep references to earlier rows instead of inventing database IDs for a preview.
function buildPlan({ categoryId, sourceKey, normalized, mode, report }, rows) {
  const bySourceItem = new Map(
    rows
      .filter(
        (row) => row.importSourceKey === sourceKey && row.importSourceItemId,
      )
      .map((row) => [row.importSourceItemId, row]),
  );
  const byImportKey = new Map(
    rows
      .filter(
        (row) => row.importSourceKey === sourceKey && row.importNormalizedKey,
      )
      .map((row) => [row.importNormalizedKey, row]),
  );
  const byCategoryName = new Map(
    rows
      .filter((row) => row.categoryId === categoryId)
      .map((row) => [comparisonKey(row.name), row]),
  );
  const operations = [];
  const summary = {
    created: 0,
    updated: 0,
    skipped: 0,
    rejected: report.length,
    total: normalized.length + report.length,
  };
  for (const item of normalized) {
    const name = comparisonKey(item.data.name);
    const existing =
      (item.sourceItemId && bySourceItem.get(item.sourceItemId)) ||
      byImportKey.get(item.normalizedKey) ||
      byCategoryName.get(name);
    const action = !existing
      ? "created"
      : mode === "create"
        ? "skipped"
        : "updated";
    operations.push({ item, action, existing });
    summary[action]++;
    if (action === "skipped") continue;
    if (existing) {
      for (const [map, key] of [
        [bySourceItem, existing.importSourceItemId],
        [byImportKey, existing.importNormalizedKey],
        [byCategoryName, comparisonKey(existing.name)],
      ]) {
        if (map.get(key) === existing) map.delete(key);
      }
    }
    const target = {
      index: item.index,
      id: existing?.id,
      name: item.data.name,
      importSourceItemId: item.sourceItemId,
      importNormalizedKey: item.normalizedKey,
    };
    if (item.sourceItemId) bySourceItem.set(item.sourceItemId, target);
    byImportKey.set(item.normalizedKey, target);
    byCategoryName.set(name, target);
  }
  return { operations, summary };
}

module.exports = {
  normalizeImportRow,
  clean,
  prayerInput,
  normalizeImportName,
  normalizeImportBody,
  comparisonKey,
  normalizeRequest,
  buildPlan,
};
