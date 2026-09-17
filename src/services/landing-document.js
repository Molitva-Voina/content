const crypto = require("node:crypto");

const SECTION_REGISTRY = Object.freeze({
  hero: ["image-background", "split"],
  "dynamic-collection": [
    "broadcast-cards",
    "community-cards",
    "book-grid",
    "news-cards",
    "schedule-list",
  ],
  "role-cards": ["three-columns", "horizontal-scroll"],
  statistics: ["default"],
  "rich-text": ["default", "steps", "two-columns"],
  cta: ["default", "banner"],
});

const DATA_SOURCE_RULES = Object.freeze({
  "prayer-sessions": {
    sorts: ["startedAt", "plannedAt", "createdAt"],
    filters: ["status", "communityId", "visibility"],
  },
  "prayer-schedule": {
    sorts: ["plannedAt", "createdAt"],
    filters: ["communityId", "visibility"],
  },
  communities: {
    sorts: ["memberCount", "createdAt", "name"],
    filters: ["groupType", "isChurchCommunity"],
  },
  "library-books": {
    sorts: ["publishedAt", "updatedAt", "name"],
    filters: ["q"],
  },
  news: {
    sorts: ["publishedAt", "createdAt"],
    filters: ["category"],
  },
  "manual-items": { sorts: ["order"], filters: [] },
});

const SAFE_SETTINGS = new Set([
  "theme",
  "headerVariant",
  "footerVariant",
  "backgroundTone",
  "spacing",
  "alignment",
  "columns",
  "containerWidth",
]);
const FORBIDDEN_KEY =
  /^(?:__proto__|prototype|constructor|script|style|template|javascript|css|html|on[a-z]+)$/i;
const DATA_URL = /^data:/i;
const BLOB_URL = /^blob:/i;
const JAVASCRIPT_URL = /^javascript:/i;
const UNSAFE_HTML = /<\/?(?:script|iframe|style)\b|\son[a-z]+\s*=/i;
const SKELETON_VARIANTS = new Set([
  "broadcast-cards",
  "community-cards",
  "schedule-list",
  "book-grid",
  "news-cards",
]);

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (isObject(value))
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable(value[key])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

const checksum = (document, seo = {}) =>
  crypto.createHash("sha256").update(stable({ document, seo })).digest("hex");

function issue(errors, field, message, critical = true) {
  errors.push({ field, message, critical });
}

function validateSafeJson(value, path, errors, assetIds, depth = 0) {
  if (depth > 30) {
    issue(errors, path, "Превышена допустимая вложенность документа");
    return;
  }
  if (typeof value === "string") {
    if (value.length > 100000)
      issue(errors, path, "Строковое значение превышает 100000 символов");
    if (DATA_URL.test(value) || BLOB_URL.test(value))
      issue(errors, path, "Data URL и Blob URL запрещены; используйте assetId");
    if (JAVASCRIPT_URL.test(value))
      issue(errors, path, "javascript: URL запрещён");
    if (UNSAFE_HTML.test(value))
      issue(errors, path, "script, iframe, style и event handlers запрещены");
    return;
  }
  if (value === null || typeof value === "boolean" || typeof value === "number")
    return;
  if (Array.isArray(value)) {
    if (value.length > 500)
      issue(errors, path, "Массив содержит слишком много элементов");
    value.forEach((item, index) =>
      validateSafeJson(item, `${path}[${index}]`, errors, assetIds, depth + 1),
    );
    return;
  }
  if (!isObject(value)) {
    issue(errors, path, "Разрешены только JSON-значения");
    return;
  }
  for (const [key, nested] of Object.entries(value)) {
    const nestedPath = path ? `${path}.${key}` : key;
    if (FORBIDDEN_KEY.test(key)) issue(errors, nestedPath, "Поле запрещено");
    if (/assetId$/i.test(key) && nested !== null) {
      if (!/^\d+$/.test(String(nested)))
        issue(
          errors,
          nestedPath,
          "assetId должен быть положительным числовым ID",
        );
      else assetIds.add(String(nested));
    }
    if (key === "skeletonVariant" && !SKELETON_VARIANTS.has(String(nested)))
      issue(errors, nestedPath, "Вариант skeleton не разрешён");
    validateSafeJson(nested, nestedPath, errors, assetIds, depth + 1);
  }
}

function validateDataSource(source, field, errors) {
  if (!isObject(source)) {
    issue(errors, field, "dataSource должен быть объектом");
    return;
  }
  const rule = DATA_SOURCE_RULES[source.kind];
  if (!rule) {
    issue(errors, `${field}.kind`, "Источник данных не разрешён");
    return;
  }
  const filters = source.filters ?? {};
  if (!isObject(filters))
    issue(errors, `${field}.filters`, "filters должен быть объектом");
  else {
    for (const key of Object.keys(filters)) {
      if (!rule.filters.includes(key))
        issue(
          errors,
          `${field}.filters.${key}`,
          "Фильтр не разрешён для источника",
        );
    }
  }
  if (source.sort !== undefined && !rule.sorts.includes(source.sort))
    issue(errors, `${field}.sort`, "Сортировка не разрешена для источника");
  if (source.order !== undefined && !["asc", "desc"].includes(source.order))
    issue(errors, `${field}.order`, "order должен быть asc или desc");
  if (
    source.limit !== undefined &&
    (!Number.isInteger(source.limit) || source.limit < 1 || source.limit > 50)
  )
    issue(
      errors,
      `${field}.limit`,
      "limit должен быть целым числом от 1 до 50",
    );
  if ("url" in source || "endpoint" in source)
    issue(errors, field, "Произвольный backend URL запрещён");
}

function validateLandingDocument(document) {
  const errors = [];
  const assetIds = new Set();
  if (!isObject(document)) {
    issue(errors, "document", "Документ должен быть объектом");
    return { valid: false, errors, assetIds: [] };
  }
  if (document.schemaVersion !== 2)
    issue(
      errors,
      "document.schemaVersion",
      "Поддерживается только schemaVersion 2",
    );
  if (!isObject(document.settings))
    issue(errors, "document.settings", "settings должен быть объектом");
  else {
    for (const key of Object.keys(document.settings)) {
      if (!SAFE_SETTINGS.has(key))
        issue(
          errors,
          `document.settings.${key}`,
          "Параметр оформления не разрешён",
        );
    }
  }
  if (!Array.isArray(document.sections)) {
    issue(errors, "document.sections", "sections должен быть массивом");
    return { valid: false, errors, assetIds: [] };
  }
  if (document.sections.length > 100)
    issue(errors, "document.sections", "Допускается не более 100 секций");
  const ids = new Set();
  document.sections.forEach((section, index) => {
    const field = `document.sections[${index}]`;
    if (!isObject(section)) {
      issue(errors, field, "Секция должна быть объектом");
      return;
    }
    if (!/^[a-z][a-z0-9-]{1,79}$/.test(String(section.id ?? "")))
      issue(errors, `${field}.id`, "Некорректный стабильный ID секции");
    else if (ids.has(section.id))
      issue(errors, `${field}.id`, "ID секции должен быть уникальным");
    else ids.add(section.id);
    const variants = SECTION_REGISTRY[section.type];
    if (!variants) issue(errors, `${field}.type`, "Тип секции не разрешён");
    else if (
      section.variant !== undefined &&
      !variants.includes(section.variant)
    )
      issue(errors, `${field}.variant`, "Вариант секции не разрешён");
    if (typeof section.enabled !== "boolean")
      issue(errors, `${field}.enabled`, "enabled должен быть boolean");
    if (!Number.isInteger(section.order))
      issue(errors, `${field}.order`, "order должен быть целым числом");
    if (!isObject(section.props))
      issue(errors, `${field}.props`, "props должен быть объектом");
    if (section.type === "dynamic-collection")
      validateDataSource(section.dataSource, `${field}.dataSource`, errors);
    validateSafeJson(section, field, errors, assetIds);
  });
  return { valid: errors.length === 0, errors, assetIds: [...assetIds] };
}

function validateSeo(seo, domainName) {
  const errors = [];
  const assetIds = new Set();
  if (!isObject(seo)) {
    issue(errors, "seo", "SEO должен быть объектом");
    return { valid: false, errors, assetIds: [] };
  }
  const title = typeof seo.title === "string" ? seo.title.trim() : "";
  const description =
    typeof seo.description === "string" ? seo.description.trim() : "";
  if (title.length < 1 || title.length > 70)
    issue(errors, "seo.title", "title должен содержать от 1 до 70 символов");
  if (description.length < 1 || description.length > 180)
    issue(
      errors,
      "seo.description",
      "description должен содержать от 1 до 180 символов",
    );
  if (seo.canonicalUrl) {
    try {
      const canonical = new URL(seo.canonicalUrl);
      if (canonical.protocol !== "https:")
        issue(
          errors,
          "seo.canonicalUrl",
          "canonicalUrl должен использовать HTTPS",
        );
      if (canonical.hostname.toLowerCase() !== String(domainName).toLowerCase())
        issue(
          errors,
          "seo.canonicalUrl",
          "canonicalUrl должен принадлежать домену страницы",
        );
    } catch {
      issue(errors, "seo.canonicalUrl", "Некорректный canonicalUrl");
    }
  }
  validateSafeJson(seo, "seo", errors, assetIds);
  return { valid: errors.length === 0, errors, assetIds: [...assetIds] };
}

function defaultLandingDocument() {
  return {
    schemaVersion: 2,
    settings: {
      theme: "default",
      headerVariant: "default",
      footerVariant: "default",
    },
    sections: [],
  };
}

function migrateLegacyDocument(legacy) {
  const document = defaultLandingDocument();
  const report = { unknownKeys: [], dataUrls: [], mappedEntries: 0 };
  if (!isObject(legacy) || legacy.schemaVersion !== 1)
    return { document, report };
  const buckets = new Map();
  for (const [key, entry] of Object.entries(legacy.entries ?? {})) {
    const sectionMatch = /section:nth-of-type\((\d+)\)/.exec(key);
    if (!sectionMatch || !isObject(entry) || typeof entry.value !== "string") {
      report.unknownKeys.push(key);
      continue;
    }
    const number = Number(sectionMatch[1]);
    if (!buckets.has(number)) buckets.set(number, []);
    const hasDataUrl = DATA_URL.test(entry.value);
    buckets.get(number).push({
      key,
      kind: entry.kind,
      value: hasDataUrl ? null : entry.value,
      ...(hasDataUrl ? { assetMigrationRequired: true } : {}),
    });
    if (hasDataUrl) report.dataUrls.push(key);
    report.mappedEntries += 1;
  }
  const blueprints = [
    ["hero-main", "hero", "image-background"],
    [
      "live-broadcasts",
      "dynamic-collection",
      "broadcast-cards",
      "prayer-sessions",
    ],
    ["about", "rich-text", "steps"],
    ["schedule", "dynamic-collection", "schedule-list", "prayer-schedule"],
    ["communities", "dynamic-collection", "community-cards", "communities"],
    ["library", "dynamic-collection", "book-grid", "library-books"],
    ["roles", "role-cards", "three-columns"],
    ["statistics", "statistics", "default"],
    ["news", "dynamic-collection", "news-cards", "news"],
  ];
  document.sections = blueprints.map(([id, type, variant, source], index) => {
    const legacyEntries = buckets.get(index + 1) ?? [];
    const section = {
      id,
      type,
      enabled: true,
      order: (index + 1) * 100,
      variant,
      props: { legacyEntries },
    };
    if (source)
      section.dataSource = {
        kind: source,
        filters: source === "prayer-sessions" ? { status: ["live"] } : {},
        sort: DATA_SOURCE_RULES[source].sorts[0],
        order: "desc",
        limit: source === "library-books" ? 4 : 3,
      };
    return section;
  });
  if (Array.isArray(legacy.rolePoints)) {
    const roles = document.sections.find((section) => section.id === "roles");
    roles.props.items = legacy.rolePoints.map((points, roleIndex) => ({
      id: `role-${roleIndex + 1}`,
      points: Array.isArray(points) ? points : [],
    }));
  }
  return { document, report };
}

module.exports = {
  SECTION_REGISTRY,
  DATA_SOURCE_RULES,
  checksum,
  validateLandingDocument,
  validateSeo,
  migrateLegacyDocument,
  defaultLandingDocument,
};
