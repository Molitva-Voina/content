const test = require("node:test");
const assert = require("node:assert/strict");

const enabled = Boolean(process.env.TEST_DATABASE_URL);

test(
  "repository: versioned update accepts the millisecond token for a microsecond database timestamp",
  { skip: !enabled },
  async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { PrismaClient } = require("@prisma/client");
    const { versionedUpdate } = require("../src/services/crud-service");
    const prisma = new PrismaClient();
    const marker = `version-${Date.now()}`;
    try {
      const category = await prisma.prayerCategory.create({
        data: {
          name: marker,
          slug: marker,
          status: "DRAFT",
          createdByUserId: 1n,
        },
      });
      await prisma.$executeRaw`
        UPDATE content.prayer_categories
        SET updated_at = '2026-09-28T12:34:56.123456Z'::timestamptz
        WHERE id = ${category.id}
      `;
      const current = await prisma.prayerCategory.findUnique({
        where: { id: category.id },
      });
      const updated = await versionedUpdate(
        "prayerCategory",
        category.id,
        current.updatedAt.toISOString(),
        { name: `${marker}-updated` },
      );
      assert.equal(updated.name, `${marker}-updated`);
      assert.ok(updated.updatedAt.getTime() > current.updatedAt.getTime());
    } finally {
      await prisma.prayerCategory.deleteMany({ where: { slug: marker } });
      await prisma.$disconnect();
    }
  },
);

test(
  "repository: drafts never appear in published category query",
  { skip: !enabled },
  async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { PrismaClient } = require("@prisma/client");
    const prisma = new PrismaClient();
    const marker = `test-${Date.now()}`;
    try {
      const draft = await prisma.prayerCategory.create({
        data: {
          name: marker,
          slug: marker,
          status: "DRAFT",
          createdByUserId: 1n,
        },
      });
      const visible = await prisma.prayerCategory.findMany({
        where: { id: draft.id, status: "PUBLISHED" },
      });
      assert.deepEqual(visible, []);
      await assert.rejects(
        prisma.prayerCategory.create({
          data: {
            name: marker,
            slug: marker,
            status: "DRAFT",
            createdByUserId: 1n,
          },
        }),
        (error) => error.code === "P2002",
      );
    } finally {
      await prisma.prayerCategory.deleteMany({ where: { slug: marker } });
      await prisma.$disconnect();
    }
  },
);

test(
  "repository: database accepts a landing contact request without user_id",
  { skip: !enabled },
  async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { PrismaClient } = require("@prisma/client");
    const prisma = new PrismaClient();
    try {
      const inserted = await prisma.$executeRaw`
      INSERT INTO content.contact_requests (name, occupation, email, message, source)
      VALUES ('php parity test', 'Тестировщик', 'php-parity@example.org', 'anonymous request', 'integration-test')
    `;
      assert.equal(inserted, 1);
    } finally {
      await prisma.contactRequest.deleteMany({
        where: { email: "php-parity@example.org" },
      });
      await prisma.$disconnect();
    }
  },
);

test(
  "repository: v8 template schema supports locale, version and strict variable metadata",
  { skip: !enabled },
  async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { PrismaClient } = require("@prisma/client");
    const prisma = new PrismaClient();
    const code = `v8.integration.${Date.now()}`;
    try {
      const template = await prisma.emailTemplate.create({
        data: {
          code,
          locale: "ru",
          version: 1,
          name: "v8 integration",
          subject: "Hello {{name}}",
          bodyHtml: "<p>{{name}}</p>",
          bodyText: "{{name}}",
          allowedVariables: ["name"],
          variableSchema: { name: { type: "string", maxLength: 100 } },
          createdByUserId: 1n,
        },
      });
      assert.equal(template.locale, "ru");
      assert.equal(template.version, 1);
      await assert.rejects(
        prisma.emailTemplate.create({
          data: {
            code,
            locale: "ru",
            name: "duplicate",
            subject: "duplicate",
            bodyHtml: "duplicate",
            allowedVariables: [],
            createdByUserId: 1n,
          },
        }),
        (error) => error.code === "P2002",
      );
    } finally {
      await prisma.emailTemplate.deleteMany({ where: { code } });
      await prisma.$disconnect();
    }
  },
);

test(
  "repository: landing revisions enforce one active draft and published immutability",
  { skip: !enabled },
  async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { PrismaClient } = require("@prisma/client");
    const prisma = new PrismaClient();
    const marker = `landing-${Date.now()}`;
    let pageId;
    let publishedId;
    try {
      const domain = await prisma.seoDomain.create({
        data: {
          domainName: `${marker}.example.org`,
          robotsTxtAllow: false,
          createdByUserId: 1n,
        },
      });
      const pageType = await prisma.pageType.create({
        data: {
          code: marker,
          name: marker,
          createdByUserId: 1n,
        },
      });
      const page = await prisma.page.create({
        data: {
          domainId: domain.id,
          pageTypeId: pageType.id,
          slug: "landing",
          name: marker,
          title: marker,
          status: "PUBLISHED",
          createdByUserId: 1n,
          publishedByUserId: 1n,
          publishedAt: new Date(),
        },
      });
      pageId = page.id;
      const published = await prisma.pageRevision.create({
        data: {
          pageId: page.id,
          revisionNumber: 1,
          schemaVersion: 2,
          status: "PUBLISHED",
          document: { schemaVersion: 2, settings: {}, sections: [] },
          seo: { title: marker, description: marker },
          checksum: "a".repeat(64),
          createdByUserId: 1n,
          publishedByUserId: 1n,
          publishedAt: new Date(),
        },
      });
      publishedId = published.id;
      await prisma.page.update({
        where: { id: page.id },
        data: { publishedRevisionId: published.id },
      });

      await assert.rejects(
        prisma.pageRevision.update({
          where: { id: published.id },
          data: {
            document: {
              schemaVersion: 2,
              settings: {},
              sections: [{ id: "forbidden-change" }],
            },
          },
        }),
      );

      await prisma.pageRevision.create({
        data: {
          pageId: page.id,
          revisionNumber: 2,
          schemaVersion: 2,
          status: "DRAFT",
          document: { schemaVersion: 2, settings: {}, sections: [] },
          seo: { title: marker, description: marker },
          checksum: "b".repeat(64),
          createdByUserId: 1n,
        },
      });
      await assert.rejects(
        prisma.pageRevision.create({
          data: {
            pageId: page.id,
            revisionNumber: 3,
            schemaVersion: 2,
            status: "REJECTED",
            document: { schemaVersion: 2, settings: {}, sections: [] },
            seo: { title: marker, description: marker },
            checksum: "c".repeat(64),
            createdByUserId: 1n,
          },
        }),
        (error) => error.code === "P2002",
      );
    } finally {
      if (publishedId)
        await prisma.pageRevision.update({
          where: { id: publishedId },
          data: { status: "ARCHIVED" },
        });
      if (pageId) await prisma.page.delete({ where: { id: pageId } });
      await prisma.pageType.deleteMany({ where: { code: marker } });
      await prisma.seoDomain.deleteMany({
        where: { domainName: `${marker}.example.org` },
      });
      await prisma.$disconnect();
    }
  },
);

test(
  "one catalog tag finds published books and prayers and can be removed",
  { skip: !enabled },
  async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { prisma } = require("../src/config/prisma");
    const tags = require("../src/services/catalog-tags");
    const books = require("../src/services/library-service");
    const prayers = require("../src/services/prayer-catalog-service");
    const marker = "tags-" + Date.now();
    const published = {
      status: "PUBLISHED",
      publishedAt: new Date(),
      publishedByUserId: 1n,
    };
    const actor = { userId: 1n, permissions: new Set(["content.publish"]) };
    const pagination = { skip: 0, limit: 12, sort: "name", order: "asc" };
    const tag = await tags.createTag({ name: marker }, actor);
    const tagId = String(tag.id);
    try {
      await assert.rejects(
        tags.createTag({ name: marker.toUpperCase() }, actor),
        { code: "TAG_EXISTS" },
      );
      const category = await prisma.prayerCategory.create({
        data: { slug: marker, name: marker, createdByUserId: 1n, ...published },
      });
      const book = await books.createBook(
        { name: marker, tagIds: [tag.id] },
        actor,
      );
      const prayer = await prayers.createPrayer(
        {
          name: marker,
          body: marker,
          categoryId: String(category.id),
          tagIds: [tag.id],
        },
        actor,
      );
      const search = async () =>
        Promise.all([
          books.listPublishedBooks({ tagId }, pagination),
          prayers.searchPublishedPrayers(undefined, pagination, tagId),
        ]);
      assert.deepEqual(
        (await search()).map((x) => x.total),
        [0, 0],
      );
      const b = await prisma.libraryBook.update({
        where: { id: book.id },
        data: published,
      });
      const p = await prisma.prayerText.update({
        where: { id: prayer.id },
        data: published,
      });
      assert.deepEqual(
        (await search()).map((x) => x.items[0].tagIds),
        [[tag.id], [tag.id]],
      );
      await assert.rejects(
        books.updateBook(
          b.id,
          { tagIds: [tag.id], expectedUpdatedAt: b.updatedAt },
          { userId: 1n, permissions: new Set() },
        ),
        { code: "PUBLISHED_EDIT_FORBIDDEN" },
      );
      for (const [row, update, table] of [
        [b, books.updateBook, prisma.libraryBook],
        [p, prayers.updatePrayer, prisma.prayerText],
      ]) {
        await assert.rejects(
          update(
            row.id,
            { tagIds: [], expectedUpdatedAt: row.updatedAt },
            actor,
          ),
          { code: "TAG_IDS_INVALID" },
        );
        await update(
          row.id,
          { name: marker, expectedUpdatedAt: row.updatedAt },
          actor,
        );
        const old = await table.update({
          where: { id: row.id },
          data: { tagIds: [] },
        });
        await assert.rejects(
          update(
            row.id,
            { name: marker, expectedUpdatedAt: old.updatedAt },
            actor,
          ),
          { code: "TAG_IDS_INVALID" },
        );
        await update(
          row.id,
          { tagIds: [tag.id], expectedUpdatedAt: old.updatedAt },
          actor,
        );
      }
      assert.deepEqual(
        (await search()).map((x) => x.total),
        [1, 1],
      );
    } finally {
      await prisma.prayerText.deleteMany({ where: { name: marker } });
      await prisma.libraryBook.deleteMany({ where: { name: marker } });
      await prisma.prayerCategory.deleteMany({ where: { slug: marker } });
      await prisma.catalogTag.delete({ where: { id: tag.id } });
      await prisma.$disconnect();
    }
  },
);

test(
  "public reading counts unique readers, ignores expired reads and hides identities",
  { skip: !enabled },
  async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { prisma } = require("../src/config/prisma");
    const library = require("../src/services/library-service");
    const name = "reader-" + Date.now();
    const asset = await prisma.asset.create({
      data: {
        kind: "BOOK_DOCUMENT",
        storageKey: name,
        originalFilename: name + ".pdf",
        mimeType: "application/pdf",
        sizeBytes: 12n,
        checksumSha256: "f".repeat(64),
        uploadedByUserId: 1n,
      },
    });
    try {
      const { id } = await prisma.libraryBook.create({
        data: { name, documentAssetId: asset.id, createdByUserId: 1n },
      });
      await assert.rejects(library.recordBookRead(id, 1n), { statusCode: 404 });
      await prisma.libraryBook.update({
        where: { id },
        data: {
          status: "PUBLISHED",
          publishedAt: new Date(),
          publishedByUserId: 1n,
        },
      });
      const counts = async () =>
        (
          await library.listPublishedBooks(
            { q: name, readers: "30d" },
            { skip: 0, limit: 10, sort: "name", order: "asc" },
          )
        ).items[0];
      for (const user of [1n, 1n, 2n]) await library.recordBookRead(id, user);
      const book = await counts();
      assert.equal(book.readerCount, 2);
      assert.ok(!("readers" in book || "_count" in book));
      await prisma.libraryBookReader.updateMany({
        where: { bookId: id, userId: 2n },
        data: { lastReadAt: new Date(0) },
      });
      assert.equal((await counts()).readerCount, 1);
    } finally {
      await prisma.libraryBook.deleteMany({ where: { name } });
      await prisma.asset.delete({ where: { id: asset.id } });
      await prisma.$disconnect();
    }
  },
);

test(
  "fulfilled request email renders the group and topic safely in both formats",
  { skip: !enabled },
  async () => {
    const {
      getActiveTemplateByCode,
      render,
    } = require("../src/services/email-template-service");
    const template = await getActiveTemplateByCode(
      "prayer.request-fulfilled",
      "ru",
    );
    const values = { groupName: "Храм <Свет>", topicName: "О здравии" };
    const rendered = render(template, values);
    assert.match(rendered.subject, /прошение о молитве удовлетворено/);
    assert.match(rendered.bodyHtml, /Храм &lt;Свет&gt;/);
    assert.match(rendered.bodyText, /Храм <Свет>/);
    for (const body of [rendered.bodyHtml, rendered.bodyText]) {
      assert.match(body, /О здравии/);
      assert.match(body, /prayer-requests#my-prayer-requests/);
      assert.doesNotMatch(body, /\{\{/);
    }
    assert.throws(
      () => render(template, { ...values, customText: "private" }),
      { code: "TEMPLATE_VARIABLE_UNKNOWN" },
    );
  },
);
