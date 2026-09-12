const test = require("node:test");
const assert = require("node:assert/strict");

const enabled = Boolean(process.env.TEST_DATABASE_URL);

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
  "repository: database rejects a new contact request without user_id",
  { skip: !enabled },
  async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { PrismaClient } = require("@prisma/client");
    const prisma = new PrismaClient();
    try {
      await assert.rejects(prisma.$executeRaw`
      INSERT INTO content.contact_requests (name, email, message, source)
      VALUES ('v2 invariant test', 'v2-invariant@example.org', 'must be rejected', 'integration-test')
    `);
    } finally {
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
