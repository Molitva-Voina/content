const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  checksum,
  validateLandingDocument,
  validateSeo,
  migrateLegacyDocument,
  defaultLegacyContent,
  ensureLegacyLandingContent,
} = require("../src/services/landing-document");
const landingCms = require("../src/services/landing-cms-service");
const { changedSectionIds, withLandingDefaults } = landingCms;
const repository = require("../src/repositories/content-repository");
const legacyCms = require("../src/services/cms-service");

const validDocument = () => ({
  schemaVersion: 2,
  settings: {
    theme: "default",
    headerVariant: "default",
    footerVariant: "default",
  },
  content: {
    ...defaultLegacyContent(),
    header: {
      ...defaultLegacyContent().header,
      brand: "Молитва Воина",
    },
    hero: {
      ...defaultLegacyContent().hero,
      title: "Молитва Воина",
      subtitle: "",
      backgroundAssetId: "125",
      actions: [],
    },
  },
  sections: [
    {
      id: "hero-main",
      type: "hero",
      enabled: true,
      order: 100,
      variant: "image-background",
      props: {
        title: "Молитва Воина",
        backgroundAssetId: "125",
      },
    },
    {
      id: "live-broadcasts",
      type: "dynamic-collection",
      enabled: true,
      order: 200,
      variant: "broadcast-cards",
      props: { title: "Прямые трансляции" },
      dataSource: {
        kind: "prayer-sessions",
        filters: { status: ["live"] },
        sort: "startedAt",
        order: "desc",
        limit: 3,
      },
    },
  ],
});

test("landing schema validates allowlisted components and collects asset IDs", () => {
  const result = validateLandingDocument(validDocument());
  assert.equal(result.valid, true);
  assert.deepEqual(result.assetIds, ["125"]);
});

test("landing defaults include the current brand and the epistle alongside public actions", () => {
  const content = defaultLegacyContent();
  assert.equal(content.header.brand, "Молитва воина Христова");
  assert.match(
    content.hero.title,
    /броню праведности.*щит веры.*шлем спасения.*меч духовный/,
  );
  assert.equal(content.hero.subtitle, "Апостол Павел");
  assert.equal(content.about.title, "Когда молитва объединяет");
  assert.equal(content.about.eyebrow, "О проекте");
  assert.match(
    content.about.bodySupplement,
    /пространство для совместной молитвы/,
  );
  assert.equal(content.features.title, "Всё для совместной молитвы");
  assert.equal(content.features.items.length, 6);
  assert.equal(content.features.items[0].icon, "🔔");
  assert.equal(content.broadcasts.title, "Присоединитесь к общей молитве");
  assert.equal(content.miracles.title, "Свидетельства веры и надежды");
  assert.equal(content.community.title, "Больше, чем просто молитва");
  assert.equal(content.community.items.length, 3);
  assert.equal(content.spiritual.title, "Верность традициям");
  assert.equal(
    content.cta.title,
    "Где двое или трое собраны во имя Моё, там Я посреди них",
  );
  assert.equal(content.contacts.title, "Свяжитесь с нами");
  assert.equal(content.contacts.items[1].value, "info@molitvavoina.ru");
  assert.equal(content.footer.brand, "Молитва воина Христова");
  assert.equal(
    content.footer.tagline,
    "Место общей молитвы, единства и духовной поддержки",
  );
  assert.equal(content.footer.copyright, "Все права защищены");
});

test("editor hydrates drafts created before landing fields were expanded", () => {
  const revision = {
    id: 17n,
    document: {
      schemaVersion: 2,
      settings: {},
      content: {
        contacts: {
          title: "Старый заголовок",
        },
      },
      sections: [],
    },
  };
  const hydrated = withLandingDefaults(revision);
  assert.notEqual(hydrated, revision);
  assert.equal(hydrated.document.content.contacts.title, "Старый заголовок");
  assert.equal(hydrated.document.content.contacts.items.length, 2);
  assert.equal(hydrated.document.content.about.eyebrow, "О проекте");
});

test("landing schema requires the fixed PHP landing content keys", () => {
  const document = validDocument();
  delete document.content.contacts;
  document.content.arbitrary = {};
  const result = validateLandingDocument(document);
  assert.equal(result.valid, false);
  assert.match(
    result.errors.map((error) => error.field).join("\n"),
    /content\.contacts|content\.arbitrary/,
  );
});

test("landing schema rejects missing and arbitrary nested fields", () => {
  const document = validDocument();
  delete document.content.about.body;
  document.content.hero.phpOnly = true;
  document.content.features.items.push({
    id: "feature-one",
    title: "Соборная молитва",
    body: "Молитесь вместе",
    arbitrary: "forbidden",
  });
  const result = validateLandingDocument(document);
  assert.equal(result.valid, false);
  assert.match(
    result.errors.map((error) => error.field).join("\n"),
    /content\.about\.body|content\.hero\.phpOnly|features\.items\[0\]\.arbitrary/,
  );
});

test("partial landing migration recursively fills defaults without replacing values", () => {
  const partial = {
    schemaVersion: 2,
    settings: { theme: "legacy" },
    content: {
      hero: { title: "Сохранённый заголовок" },
      contacts: { body: "Сохранённый текст" },
    },
    sections: [],
  };
  const migrated = ensureLegacyLandingContent(partial);
  assert.equal(migrated.content.hero.title, "Сохранённый заголовок");
  assert.equal(migrated.content.contacts.body, "Сохранённый текст");
  assert.equal(migrated.content.contacts.showContactChannels, true);
  assert.ok(migrated.content.footer.navigation);
});

test("landing schema rejects DOM-unsafe content, data URLs and arbitrary APIs", () => {
  const document = validDocument();
  document.sections[0].props.backgroundAssetId = "data:image/png;base64,AAAA";
  document.sections[0].props.onclick = "alert(1)";
  document.sections[1].dataSource.url = "https://attacker.example/api";
  const result = validateLandingDocument(document);
  assert.equal(result.valid, false);
  assert.match(
    result.errors.map((error) => error.message).join("\n"),
    /assetId|Data URL|Поле запрещено|backend URL/,
  );
});

test("SEO requires bounded text and HTTPS on the page domain", () => {
  const valid = validateSeo(
    {
      title: "Молитва Воина",
      description: "Цифровое пространство для соборной молитвы",
      canonicalUrl: "https://molitvavoina.ru/",
      robots: "index,follow",
      ogImageAssetId: "125",
    },
    "molitvavoina.ru",
  );
  assert.equal(valid.valid, true);
  assert.deepEqual(valid.assetIds, ["125"]);

  const invalid = validateSeo(
    {
      title: "",
      description: "x".repeat(181),
      canonicalUrl: "http://evil.example/",
    },
    "molitvavoina.ru",
  );
  assert.equal(invalid.valid, false);
  assert.equal(invalid.errors.length, 4);
});

test("checksum is stable for equivalent key ordering", () => {
  const left = checksum(
    { schemaVersion: 2, settings: {}, sections: [] },
    {
      title: "Title",
      description: "Description",
    },
  );
  const right = checksum(
    { sections: [], settings: {}, schemaVersion: 2 },
    { description: "Description", title: "Title" },
  );
  assert.equal(left, right);
  assert.match(left, /^[a-f0-9]{64}$/);
});

test("legacy migration creates stable sections and reports unknown bindings", () => {
  const { document, report } = migrateLegacyDocument({
    schemaVersion: 1,
    entries: {
      "text:section:nth-of-type(1)>h1:nth-of-type(1)": {
        kind: "text",
        value: "Заголовок",
      },
      unknown: { kind: "text", value: "Неизвестно" },
    },
    rolePoints: [[{ id: "join", text: "Присоединиться" }]],
  });
  assert.equal(document.schemaVersion, 2);
  assert.equal(document.sections[0].id, "hero-main");
  assert.equal(document.sections[6].props.items[0].points[0].id, "join");
  assert.deepEqual(report.unknownKeys, ["unknown"]);
});

test("changed section audit includes updates, additions and removals", () => {
  const before = validDocument();
  const after = JSON.parse(JSON.stringify(before));
  after.sections[0].props.title = "Новый заголовок";
  after.sections.pop();
  after.sections.push({
    id: "cta-final",
    type: "cta",
    enabled: true,
    order: 900,
    variant: "banner",
    props: {},
  });
  assert.deepEqual(changedSectionIds(before, after).sort(), [
    "cta-final",
    "hero-main",
    "live-broadcasts",
  ]);
});

test("revision migration enforces immutable publications and one active draft", () => {
  const migration = fs.readFileSync(
    path.resolve(
      __dirname,
      "../src/api/models/migrations/0006_landing_cms_revisions/migration.sql",
    ),
    "utf8",
  );
  assert.match(migration, /uq_content_page_revisions_active_draft/);
  assert.match(migration, /WHERE status IN \('draft', 'rejected'\)/);
  assert.match(migration, /trg_content_page_revisions_immutable/);
  assert.match(migration, /published_revision_id/);
  assert.match(migration, /draft_revision_id/);
});

test("publication archives the old revision and switches the page in one transaction", async () => {
  const originals = {};
  const replace = (name, implementation) => {
    originals[name] = repository[name];
    repository[name] = implementation;
  };
  const previous = {
    id: 10n,
    pageId: 1n,
    revisionNumber: 1,
    schemaVersion: 2,
    status: "PUBLISHED",
    document: validDocument(),
    seo: {
      title: "Старая версия",
      description: "Описание старой опубликованной версии",
    },
  };
  const candidate = {
    id: 11n,
    pageId: 1n,
    revisionNumber: 2,
    schemaVersion: 2,
    status: "IN_REVIEW",
    document: validDocument(),
    seo: {
      title: "Новая версия",
      description: "Описание новой опубликованной версии",
      canonicalUrl: "https://molitvavoina.ru/landing",
    },
    checksum: "a".repeat(64),
    page: { id: 1n, domain: { domainName: "molitvavoina.ru" } },
  };
  const page = {
    id: 1n,
    title: "Молитва Воина",
    slug: "landing",
    domain: { domainName: "molitvavoina.ru" },
    pageType: { code: "landing" },
    publishedRevisionId: 10n,
    draftRevisionId: 11n,
    publishedRevision: previous,
    draftRevision: candidate,
  };
  const operations = [];

  try {
    replace("transaction", async (work) => {
      operations.push("transaction:start");
      const result = await work({ transaction: true });
      operations.push("transaction:commit");
      return result;
    });
    replace("findUnique", async (model, args) => {
      if (model === "pageRevision") {
        if (args.where.id === candidate.id) return candidate;
        if (args.where.id === previous.id) return previous;
      }
      if (model === "page") return page;
      return null;
    });
    replace("findMany", async (model) =>
      model === "asset" ? [{ id: 125n }] : [],
    );
    replace("update", async (model, args) => {
      if (model === "pageRevision") {
        const revision = args.where.id === previous.id ? previous : candidate;
        Object.assign(revision, args.data);
        operations.push(`revision:${revision.id}:${revision.status}`);
        return revision;
      }
      if (model === "page") {
        Object.assign(page, args.data);
        operations.push(`page:${page.publishedRevisionId}`);
        return page;
      }
      throw new Error(`Unexpected update ${model}`);
    });
    replace("create", async (model) => {
      operations.push(`create:${model}`);
      return {};
    });

    const result = await landingCms.publishRevision(candidate.id, {
      userId: 42n,
      requestId: "request-1",
      permissions: new Set(["content.publish"]),
    });

    assert.equal(result.status, "PUBLISHED");
    assert.equal(previous.status, "ARCHIVED");
    assert.equal(page.publishedRevisionId, candidate.id);
    assert.equal(page.draftRevisionId, null);
    assert.deepEqual(operations.slice(0, 4), [
      "transaction:start",
      `revision:${previous.id}:ARCHIVED`,
      `revision:${candidate.id}:PUBLISHED`,
      `page:${candidate.id}`,
    ]);
    assert.equal(operations.at(-1), "transaction:commit");
    assert.ok(operations.includes("create:workflowEvent"));
    assert.ok(operations.includes("create:outboxEvent"));
  } finally {
    Object.assign(repository, originals);
  }
});

test("admin update publishes content and switches the page in one transaction", async () => {
  const originals = {};
  const replace = (name, implementation) => {
    originals[name] = repository[name];
    repository[name] = implementation;
  };
  const oldDocument = validDocument();
  const newDocument = validDocument();
  newDocument.sections[0].props.title = "Новый опубликованный заголовок";
  const previous = {
    id: 20n,
    pageId: 1n,
    status: "PUBLISHED",
    document: oldDocument,
  };
  const candidate = {
    id: 21n,
    pageId: 1n,
    revisionNumber: 2,
    schemaVersion: 2,
    status: "DRAFT",
    version: 1,
    document: oldDocument,
    seo: {
      title: "Молитва Воина",
      description: "Описание новой опубликованной версии",
      canonicalUrl: "https://molitvavoina.ru/landing",
    },
    checksum: "a".repeat(64),
    page: { id: 1n, domain: { domainName: "molitvavoina.ru" } },
  };
  const page = {
    id: 1n,
    slug: "landing",
    domain: { domainName: "molitvavoina.ru" },
    pageType: { code: "landing" },
    publishedRevisionId: previous.id,
    draftRevisionId: candidate.id,
    publishedRevision: previous,
    draftRevision: candidate,
  };
  const operations = [];

  try {
    replace("transaction", async (work) => {
      operations.push("transaction:start");
      const result = await work({ transaction: true });
      operations.push("transaction:commit");
      return result;
    });
    replace("findUnique", async (model, args) => {
      if (model === "pageRevision") {
        if (args.where.id === candidate.id) return candidate;
        if (args.where.id === previous.id) return previous;
      }
      if (model === "page") return page;
      return null;
    });
    replace("findMany", async (model) =>
      model === "asset" ? [{ id: 125n }] : [],
    );
    replace("updateMany", async (model, args) => {
      assert.equal(model, "pageRevision");
      assert.equal(args.where.version, 1);
      assert.deepEqual(args.where.status.in, [
        "DRAFT",
        "REJECTED",
        "IN_REVIEW",
      ]);
      Object.assign(candidate, args.data, {
        version: candidate.version + 1,
      });
      operations.push(`publish:${candidate.id}`);
      return { count: 1 };
    });
    replace("deleteMany", async (model) => {
      operations.push(`delete:${model}`);
      return { count: 0 };
    });
    replace("update", async (model, args) => {
      if (model === "pageRevision") {
        Object.assign(previous, args.data);
        operations.push(`archive:${previous.id}`);
        return previous;
      }
      if (model === "page") {
        Object.assign(page, args.data);
        operations.push(`page:${page.publishedRevisionId}`);
        return page;
      }
      throw new Error(`Unexpected update ${model}`);
    });
    replace("create", async (model) => {
      operations.push(`create:${model}`);
      return {};
    });

    const result = await landingCms.publishRevisionUpdate(
      candidate.id,
      {
        document: newDocument,
        seo: candidate.seo,
        expectedVersion: 1,
      },
      {
        userId: 42n,
        requestId: "request-direct-publish",
        permissions: new Set(["content.cms.manage", "content.publish"]),
      },
    );

    assert.equal(result.status, "PUBLISHED");
    assert.equal(result.version, 2);
    assert.equal(
      result.document.sections[0].props.title,
      newDocument.sections[0].props.title,
    );
    assert.equal(previous.status, "ARCHIVED");
    assert.equal(page.publishedRevisionId, candidate.id);
    assert.equal(page.draftRevisionId, null);
    assert.deepEqual(operations.slice(0, 5), [
      "transaction:start",
      `publish:${candidate.id}`,
      "delete:pageRevisionAsset",
      "create:pageRevisionAsset",
      `archive:${previous.id}`,
    ]);
    assert.equal(operations.at(-1), "transaction:commit");
    assert.ok(operations.includes("create:workflowEvent"));
    assert.ok(operations.includes("create:outboxEvent"));
  } finally {
    Object.assign(repository, originals);
  }
});

test("admin update can recover and publish a revision left in review", async () => {
  const originals = {};
  const replace = (name, implementation) => {
    originals[name] = repository[name];
    repository[name] = implementation;
  };
  const candidate = {
    id: 31n,
    pageId: 1n,
    revisionNumber: 3,
    schemaVersion: 2,
    status: "IN_REVIEW",
    version: 4,
    document: validDocument(),
    seo: {
      title: "Молитва Воина",
      description: "Описание опубликованной версии",
      canonicalUrl: "https://molitvavoina.ru/landing",
    },
    page: { id: 1n, domain: { domainName: "molitvavoina.ru" } },
  };
  const page = {
    id: 1n,
    slug: "landing",
    domain: { domainName: "molitvavoina.ru" },
    pageType: { code: "landing" },
    publishedRevisionId: null,
    draftRevisionId: candidate.id,
    publishedRevision: null,
    draftRevision: candidate,
  };

  try {
    replace("transaction", async (work) => work({ transaction: true }));
    replace("findUnique", async (model) =>
      model === "pageRevision" ? candidate : page,
    );
    replace("findMany", async (model) =>
      model === "asset" ? [{ id: 125n }] : [],
    );
    replace("updateMany", async (_model, args) => {
      Object.assign(candidate, args.data, { version: candidate.version + 1 });
      return { count: 1 };
    });
    replace("deleteMany", async () => ({ count: 0 }));
    replace("update", async (_model, args) => {
      Object.assign(page, args.data);
      return page;
    });
    replace("create", async () => ({}));

    const result = await landingCms.publishRevisionUpdate(
      candidate.id,
      {
        document: candidate.document,
        seo: candidate.seo,
        expectedVersion: 4,
      },
      { userId: 42n, permissions: new Set() },
    );
    assert.equal(result.status, "PUBLISHED");
    assert.equal(result.version, 5);
  } finally {
    Object.assign(repository, originals);
  }
});

test("legacy body writes stop after a page enters revision mode", async () => {
  const original = repository.findUnique;
  repository.findUnique = async () => ({
    publishedRevisionId: 10n,
    draftRevisionId: null,
  });
  try {
    await assert.rejects(
      legacyCms.updatePage(
        1n,
        { body: JSON.stringify({ schemaVersion: 1 }) },
        { userId: 42n },
      ),
      (error) =>
        error.statusCode === 409 && error.code === "PAGE_REVISION_API_REQUIRED",
    );
  } finally {
    repository.findUnique = original;
  }
});

test("hero quotes preserve old pages and allow ordered slides with shared or individual icons", () => {
  const page = validDocument();
  assert.equal(validateLandingDocument(page).valid, true);
  const hero = page.content.hero;
  const quote = {
    id: "verse-14",
    text: "Длинная цитата.\n".repeat(220),
    author: "Апостол Павел",
    reference: "Еф. 6:14",
    href: "https://bible.by/syn/56/6/#14",
    iconAssetId: "882",
  };
  hero.sharedIcon = true;
  hero.iconAssetId = "881";
  hero.quotes = [quote];
  const result = validateLandingDocument(page);
  assert.deepEqual(result.errors, []);
  assert.ok(result.assetIds.includes("881") && result.assetIds.includes("882"));
  hero.sharedIcon = false;
  hero.quotes = Array.from({ length: 7 }, (_, i) => ({
    ...quote,
    id: "slide-" + i,
    href: null,
    iconAssetId: null,
  }));
  assert.deepEqual(validateLandingDocument(page).errors, []);
  const previous = checksum(page);
  hero.quotes.reverse();
  assert.notEqual(checksum(page), previous);
  assert.deepEqual(
    ensureLegacyLandingContent(page).content.hero.quotes,
    hero.quotes,
  );
});

test("hero rejects ambiguous or unsafe quote data", () => {
  const page = validDocument();
  const quote = {
    id: "verse-14",
    text: "Текст",
    author: "Апостол Павел",
    reference: "Еф. 6:14",
  };
  for (const quotes of [
    [],
    [quote, quote],
    ...[
      { text: "  " },
      { text: "я".repeat(10001) },
      { reference: 14 },
      { href: "javascript:alert(1)" },
      { href: "https://" },
      { iconAssetId: "0" },
      { iconAssetId: "data:image/png;base64,xxx" },
      { html: "<b>raw</b>" },
    ].map((patch) => [{ ...quote, ...patch }]),
  ]) {
    page.content.hero.quotes = quotes;
    assert.equal(validateLandingDocument(page).valid, false);
  }
  page.content.hero.quotes = [quote];
  page.content.hero.sharedIcon = "yes";
  assert.equal(validateLandingDocument(page).valid, false);
});
