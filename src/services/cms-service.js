const {
  landingSlug,
  landingPermission,
  checkLandingPage,
} = require("./landing-access");
const repo = require("../repositories/content-repository");
const { errors } = require("../errors/app-error");
const {
  auditedCreate,
  versionedUpdate,
  deleteDraft,
} = require("./crud-service");
const {
  normalizeDomain,
  stripUnsafeHtml,
  escapeXml,
} = require("../utils/content");
const { only, string, boolean, id, enumValue } = require("../utils/validation");

const clean = (data) =>
  Object.fromEntries(
    Object.entries(data).filter(([, value]) => value !== undefined),
  );
const codePattern = /^[a-z][a-z0-9_.-]{1,49}$/;
const slugPattern = /^(?:|[a-z0-9]+(?:[/-][a-z0-9]+)*)$/;

function canonical(value) {
  const result = string(value, "canonicalUrl", { max: 500, nullable: true });
  if (!result) return result;
  let url;
  try {
    url = new URL(result);
  } catch {
    throw errors.unprocessable(
      "CANONICAL_URL_INVALID",
      "Некорректный canonicalUrl",
    );
  }
  if (!["http:", "https:"].includes(url.protocol))
    throw errors.unprocessable(
      "CANONICAL_URL_INVALID",
      "canonicalUrl должен использовать HTTP(S)",
    );
  return url.toString();
}

async function resolvePublishedPage(domain, slug = "") {
  const domainName = normalizeDomain(domain);
  const page = await repo.findFirst("page", {
    where: {
      domain: { domainName: { equals: domainName, mode: "insensitive" } },
      slug,
      status: "PUBLISHED",
    },
    select: {
      id: true,
      slug: true,
      name: true,
      title: true,
      description: true,
      body: true,
      seoText: true,
      aboutTheSection: true,
      canonicalUrl: true,
      publishedAt: true,
      updatedAt: true,
      domain: {
        select: {
          domainName: true,
          countryCode: true,
          regionName: true,
          cityName: true,
        },
      },
      pageType: { select: { code: true, name: true } },
    },
  });
  if (!page) throw errors.notFound("PAGE_NOT_FOUND", "Страница не найдена");
  return page;
}

const listPageTypes = () =>
  repo.findMany("pageType", {
    orderBy: { name: "asc" },
    include: { _count: { select: { pages: true } } },
  });

function createPageType(input, actor) {
  only(input, ["code", "name", "isActive"]);
  return repo.create("pageType", {
    data: {
      code: string(input.code, "code", {
        required: true,
        max: 50,
        pattern: codePattern,
      }),
      name: string(input.name, "name", { required: true, max: 100 }),
      isActive: boolean(input.isActive, "isActive") ?? true,
      createdByUserId: actor.userId,
    },
  });
}

function updatePageType(pageTypeId, input, actor) {
  only(input, ["name", "isActive", "expectedUpdatedAt"]);
  return versionedUpdate(
    "pageType",
    pageTypeId,
    input.expectedUpdatedAt,
    clean({
      name: string(input.name, "name", { max: 100 }),
      isActive: boolean(input.isActive, "isActive"),
      updatedByUserId: actor.userId,
    }),
  );
}

async function deletePageType(pageTypeId) {
  const item = await repo.findUnique("pageType", {
    where: { id: pageTypeId },
    include: { _count: { select: { pages: true } } },
  });
  if (!item)
    throw errors.notFound("PAGE_TYPE_NOT_FOUND", "Тип страницы не найден");
  if (item._count.pages)
    throw errors.conflict("PAGE_TYPE_IN_USE", "Тип используется страницами");
  await repo.delete("pageType", { where: { id: pageTypeId } });
}

const listSeoDomains = () =>
  repo.findMany("seoDomain", {
    orderBy: { domainName: "asc" },
    include: { _count: { select: { pages: true } } },
  });

async function getSeoDomain(domainId) {
  const result = await repo.findUnique("seoDomain", {
    where: { id: domainId },
    include: { _count: { select: { pages: true } } },
  });
  if (!result) throw errors.notFound("SEO_DOMAIN_NOT_FOUND", "Домен не найден");
  return result;
}

async function createSeoDomain(input, actor) {
  only(input, [
    "domainName",
    "countryCode",
    "regionName",
    "cityName",
    "robotsTxtAllow",
  ]);
  const domainName = normalizeDomain(input.domainName);
  const existing = await repo.findFirst("seoDomain", {
    where: { domainName: { equals: domainName, mode: "insensitive" } },
  });
  if (existing) return existing;
  try {
    return await repo.create("seoDomain", {
      data: {
        domainName,
        countryCode:
          input.countryCode == null
            ? null
            : string(input.countryCode, "countryCode", {
                pattern: /^[A-Za-z]{2}$/,
                max: 2,
              }).toUpperCase(),
        regionName: string(input.regionName, "regionName", {
          max: 150,
          nullable: true,
        }),
        cityName: string(input.cityName, "cityName", {
          max: 150,
          nullable: true,
        }),
        robotsTxtAllow:
          boolean(input.robotsTxtAllow, "robotsTxtAllow") ?? false,
        createdByUserId: actor.userId,
      },
    });
  } catch (error) {
    if (error?.code !== "P2002") throw error;
    const concurrent = await repo.findFirst("seoDomain", {
      where: { domainName: { equals: domainName, mode: "insensitive" } },
    });
    if (concurrent) return concurrent;
    throw error;
  }
}

function updateSeoDomain(domainId, input, actor) {
  only(input, [
    "countryCode",
    "regionName",
    "cityName",
    "robotsTxtAllow",
    "expectedUpdatedAt",
  ]);
  const country =
    input.countryCode === null
      ? null
      : input.countryCode === undefined
        ? undefined
        : string(input.countryCode, "countryCode", {
            pattern: /^[A-Za-z]{2}$/,
            max: 2,
          }).toUpperCase();
  return versionedUpdate(
    "seoDomain",
    domainId,
    input.expectedUpdatedAt,
    clean({
      countryCode: country,
      regionName: string(input.regionName, "regionName", {
        max: 150,
        nullable: true,
      }),
      cityName: string(input.cityName, "cityName", {
        max: 150,
        nullable: true,
      }),
      robotsTxtAllow: boolean(input.robotsTxtAllow, "robotsTxtAllow"),
      updatedByUserId: actor.userId,
    }),
  );
}

async function deleteSeoDomain(domainId, confirmDomainName, actor) {
  const domain = await getSeoDomain(domainId);
  if (normalizeDomain(confirmDomainName) !== domain.domainName.toLowerCase())
    throw errors.conflict(
      "DOMAIN_DELETE_CONFIRMATION_INVALID",
      "confirmDomainName не совпадает",
    );
  await repo.transaction(async (tx) => {
    await repo.lockById("seoDomain", domainId, tx);
    if (
      await repo.count("page", { where: { domainId, slug: landingSlug } }, tx)
    )
      checkLandingPage(actor, landingSlug);
    await repo.delete("seoDomain", { where: { id: domainId } }, tx);
  });
}

function pageInput(input, patch = false) {
  only(input, [
    "domainId",
    "pageTypeId",
    "slug",
    "name",
    "title",
    "description",
    "body",
    "seoText",
    "aboutTheSection",
    "canonicalUrl",
    ...(patch ? ["expectedUpdatedAt"] : []),
  ]);
  return clean({
    domainId:
      input.domainId === undefined ? undefined : id(input.domainId, "domainId"),
    pageTypeId:
      input.pageTypeId === undefined
        ? undefined
        : id(input.pageTypeId, "pageTypeId"),
    slug: string(input.slug, "slug", {
      required: !patch,
      max: 200,
      pattern: slugPattern,
    }),
    name: string(input.name, "name", { required: !patch, max: 100 }),
    title: string(input.title, "title", { required: !patch, max: 200 }),
    description: string(input.description, "description", {
      max: 500,
      nullable: true,
    }),
    body:
      input.body === undefined
        ? undefined
        : stripUnsafeHtml(
            string(input.body, "body", {
              max: 500000,
              nullable: true,
              trim: false,
            }),
          ),
    seoText:
      input.seoText === undefined
        ? undefined
        : stripUnsafeHtml(
            string(input.seoText, "seoText", {
              max: 200000,
              nullable: true,
              trim: false,
            }),
          ),
    aboutTheSection:
      input.aboutTheSection === undefined
        ? undefined
        : stripUnsafeHtml(
            string(input.aboutTheSection, "aboutTheSection", {
              max: 200000,
              nullable: true,
              trim: false,
            }),
          ),
    canonicalUrl:
      input.canonicalUrl === undefined
        ? undefined
        : canonical(input.canonicalUrl),
  });
}

async function validatePageRefs(data) {
  const [domain, type] = await Promise.all([
    data.domainId
      ? repo.findUnique("seoDomain", { where: { id: data.domainId } })
      : true,
    data.pageTypeId
      ? repo.findUnique("pageType", { where: { id: data.pageTypeId } })
      : true,
  ]);
  if (!domain) throw errors.notFound("SEO_DOMAIN_NOT_FOUND", "Домен не найден");
  if (!type)
    throw errors.notFound("PAGE_TYPE_NOT_FOUND", "Тип страницы не найден");
  if (type !== true && !type.isActive)
    throw errors.unprocessable("PAGE_TYPE_INACTIVE", "Тип страницы отключён");
}

async function listAdminPages(filters, pagination, actor) {
  const where = actor.permissions.has(landingPermission)
    ? {}
    : { slug: { not: landingSlug } };
  if (filters.domainId) where.domainId = id(filters.domainId, "domainId");
  if (filters.pageTypeId)
    where.pageTypeId = id(filters.pageTypeId, "pageTypeId");
  if (filters.status)
    where.status = enumValue(filters.status, "status", [
      "DRAFT",
      "IN_REVIEW",
      "REJECTED",
      "PUBLISHED",
      "ARCHIVED",
    ]);
  if (filters.q)
    where.OR = [
      { title: { contains: filters.q, mode: "insensitive" } },
      { name: { contains: filters.q, mode: "insensitive" } },
      { body: { contains: filters.q, mode: "insensitive" } },
    ];
  const [items, total] = await Promise.all([
    repo.findMany("page", {
      where,
      include: { domain: true, pageType: true },
      skip: pagination.skip,
      take: pagination.limit,
      orderBy: { [pagination.sort]: pagination.order },
    }),
    repo.count("page", { where }),
  ]);
  return { items, total };
}

async function getAdminPage(pageId, actor) {
  const result = await repo.findUnique("page", {
    where: { id: pageId },
    include: { domain: true, pageType: true },
  });
  if (!result) throw errors.notFound("PAGE_NOT_FOUND", "Страница не найдена");
  checkLandingPage(actor, result.slug);
  return result;
}

async function ensureLandingPage(domain, actor) {
  const requested = normalizeDomain(domain);
  const primary = "molitvavoina.ru";
  const lookup = (domainName) =>
    repo.findFirst("page", {
      where: {
        slug: landingSlug,
        domain: { domainName: { equals: domainName, mode: "insensitive" } },
      },
      include: { domain: true, pageType: true },
    });
  const existing =
    (await lookup(requested)) ??
    (requested !== primary ? await lookup(primary) : null);
  if (existing) return existing;
  const site =
    (await repo.findFirst("seoDomain", {
      where: { domainName: { equals: requested, mode: "insensitive" } },
    })) ??
    (await createSeoDomain(
      { domainName: primary, robotsTxtAllow: true },
      actor,
    ));
  const type = await repo.upsert("pageType", {
    where: { code: "landing" },
    update: {},
    create: {
      code: "landing",
      name: "Лендинг",
      createdByUserId: actor.userId,
    },
  });
  try {
    return await createPage(
      {
        domainId: String(site.id),
        pageTypeId: String(type.id),
        slug: landingSlug,
        name: "Главный лендинг",
        title: "Молитва воина Христова — соборная молитва онлайн",
        description: "Управляемый контент главной страницы",
        body: JSON.stringify({ schemaVersion: 1, entries: {}, rolePoints: [] }),
      },
      actor,
    );
  } catch (error) {
    if (error.code !== "P2002") throw error;
    const concurrent = await lookup(site.domainName);
    if (!concurrent) throw error;
    return concurrent;
  }
}

async function createPage(input, actor) {
  checkLandingPage(actor, input.slug);
  const data = pageInput(input);
  await validatePageRefs(data);
  return auditedCreate(
    "page",
    { ...data, createdByUserId: actor.userId },
    "PAGE",
    actor,
    { domain: true, pageType: true },
  );
}

async function updatePage(pageId, input, actor) {
  if (input.body !== undefined) {
    const current = await repo.findUnique("page", {
      where: { id: pageId },
      select: { publishedRevisionId: true, draftRevisionId: true },
    });
    if (!current)
      throw errors.notFound("PAGE_NOT_FOUND", "Страница не найдена");
    if (current.publishedRevisionId || current.draftRevisionId)
      throw errors.conflict(
        "PAGE_REVISION_API_REQUIRED",
        "Контент страницы управляется через API ревизий",
      );
  }
  checkLandingPage(actor, input.slug);
  const data = pageInput(input, true);
  await validatePageRefs(data);
  return versionedUpdate(
    "page",
    pageId,
    input.expectedUpdatedAt,
    { ...data, updatedByUserId: actor.userId },
    { entityType: "PAGE", actor },
  );
}

const deletePage = (pageId, actor) =>
  deleteDraft("page", pageId, { entityType: "PAGE", actor });
const renderPagePreview = getAdminPage;

async function buildSitemap(domain) {
  const domainName = normalizeDomain(domain);
  const record = await repo.findFirst("seoDomain", {
    where: { domainName: { equals: domainName, mode: "insensitive" } },
  });
  if (!record) throw errors.notFound("SEO_DOMAIN_NOT_FOUND", "Домен не найден");
  const pages = await repo.findMany("page", {
    where: { domainId: record.id, status: "PUBLISHED" },
    orderBy: { slug: "asc" },
  });
  const urls = pages
    .map((page) => {
      const fallbackUrl = `https://${record.domainName}/${page.slug}`;
      const location = escapeXml(page.canonicalUrl || fallbackUrl);
      const modified = page.updatedAt.toISOString();
      return `  <url><loc>${location}</loc><lastmod>${modified}</lastmod></url>`;
    })
    .join("\n");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    urls,
    "</urlset>",
  ].join("\n");
}

async function buildRobots(domain) {
  const domainName = normalizeDomain(domain);
  const record = await repo.findFirst("seoDomain", {
    where: { domainName: { equals: domainName, mode: "insensitive" } },
  });
  if (!record) throw errors.notFound("SEO_DOMAIN_NOT_FOUND", "Домен не найден");
  return record.robotsTxtAllow
    ? `User-agent: *\nAllow: /\nSitemap: https://${record.domainName}/sitemap.xml\n`
    : "User-agent: *\nDisallow: /\n";
}

module.exports = {
  ensureLandingPage,
  resolvePublishedPage,
  listPageTypes,
  createPageType,
  updatePageType,
  deletePageType,
  listSeoDomains,
  getSeoDomain,
  createSeoDomain,
  updateSeoDomain,
  deleteSeoDomain,
  listAdminPages,
  getAdminPage,
  createPage,
  updatePage,
  deletePage,
  renderPagePreview,
  buildSitemap,
  buildRobots,
};
