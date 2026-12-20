const express = require("express");
const asyncHandler = require("../../utils/async-handler");
const { success } = require("../../utils/json");
const { parseQuery, pageMeta } = require("../../utils/query");
const { id } = require("../../utils/validation");
const { publicCache, noStore } = require("../../middleware/cache");
const rateLimit = require("../../middleware/rate-limit");
const {
  authenticate,
  optionalAuthenticate,
} = require("../../middleware/authenticate");
const prayers = require("../../services/prayer-catalog-service");
const personalPrayers = require("../../services/personal-prayer-service");
const tags = require("../../services/catalog-tags");
const library = require("../../services/library-service");
const cms = require("../../services/cms-service");
const landingCms = require("../../services/landing-cms-service");
const legal = require("../../services/legal-document-service");
const channels = require("../../services/contact-channel-service");
const occupations = require("../../services/occupation-service");
const requests = require("../../services/contact-request-service");
const settings = require("../../config/settings");

const router = express.Router();
router.use((req, res, next) =>
  ["GET", "HEAD"].includes(req.method) && !req.path.startsWith("/me/")
    ? optionalAuthenticate(req, res, next)
    : next(),
);
router.use((req, res, next) =>
  ["GET", "HEAD"].includes(req.method) && !req.path.startsWith("/me/")
    ? rateLimit.publicRead()(req, res, next)
    : next(),
);
const sendList = (req, res, result, pagination) =>
  res.json(
    success(
      req,
      result.items,
      pageMeta(pagination.page, pagination.limit, result.total),
    ),
  );
const assertQuery = (query, allowed = []) => {
  const unknown = Object.keys(query).filter((key) => !allowed.includes(key));
  if (unknown.length)
    throw require("../../errors/app-error").errors.badRequest(
      "UNKNOWN_FILTER",
      "Неизвестный query-параметр",
      unknown.map((field) => ({ field })),
    );
};

router.get("/meta", publicCache(300), (req, res) =>
  res.json(
    success(req, {
      service: "content",
      apiVersion: "v1",
      capabilities: ["prayers", "library", "cms", "seo", "legal", "contacts"],
      access: {
        anonymousRead: true,
        anonymousMutations: false,
        guestCredentialsAccepted: false,
      },
    }),
  ),
);

router.get(
  "/prayer-categories",
  publicCache(60),
  asyncHandler(async (req, res) => {
    if (Object.keys(req.query).length)
      throw require("../../errors/app-error").errors.badRequest(
        "UNKNOWN_FILTER",
        "Этот endpoint не принимает query-параметры",
      );
    res.json(success(req, await prayers.listPublishedCategories()));
  }),
);
router.get(
  "/prayer-categories/:slug",
  publicCache(60),
  asyncHandler(async (req, res) =>
    res.json(
      success(req, await prayers.getPublishedCategoryBySlug(req.params.slug)),
    ),
  ),
);
router.get(
  "/prayer-categories/:slug/prayers",
  publicCache(60),
  asyncHandler(async (req, res) => {
    const pagination = parseQuery(req.query, {
      filters: [],
      sorts: ["sortOrder", "name"],
      defaultSort: "sortOrder",
      defaultOrder: "asc",
    });
    const result = await prayers.listPublishedPrayersByCategory(
      req.params.slug,
      pagination,
    );
    res.json(
      success(
        req,
        { category: result.category, prayers: result.items },
        pageMeta(pagination.page, pagination.limit, result.total),
      ),
    );
  }),
);
router.get(
  "/prayers/options",
  publicCache(60),
  asyncHandler(async (req, res) => {
    assertQuery(req.query, ["page", "limit"]);
    const pagination = parseQuery(req.query);
    sendList(req, res, await prayers.listPublishedPrayerOptions(pagination), pagination);
  }),
);
router.get(
  "/prayers/search",
  publicCache(30),
  asyncHandler(async (req, res) => {
    const pagination = parseQuery(req.query, {
      filters: ["q", "tagId"],
      sorts: ["sortOrder", "name"],
      defaultSort: "sortOrder",
      defaultOrder: "asc",
    });
    sendList(
      req,
      res,
      await prayers.searchPublishedPrayers(req.query.q, pagination, req.query.tagId),
      pagination,
    );
  }),
);
router.get(
  "/prayers/cards",
  publicCache(60),
  asyncHandler(async (req, res) => {
    assertQuery(req.query, ["page", "limit"]);
    const pagination = parseQuery(req.query);
    sendList(req, res, await prayers.listPrayerCards(pagination), pagination);
  }),
);
router.get(
  "/prayers/:id",
  publicCache(60),
  asyncHandler(async (req, res) =>
    res.json(success(req, await prayers.getPublishedPrayer(id(req.params.id)))),
  ),
);

if (settings.features.personalPrayers) {
  router.get(
    "/me/personal-prayers",
    noStore,
    authenticate,
    asyncHandler(async (req, res) =>
      res.json(success(req, await personalPrayers.list(req.actor.userId))),
    ),
  );
  router.post(
    "/me/personal-prayers",
    noStore,
    authenticate,
    asyncHandler(async (req, res) =>
      res
        .status(201)
        .json(
          success(
            req,
            await personalPrayers.create(req.body, req.actor.userId),
          ),
        ),
    ),
  );
  router.patch(
    "/me/personal-prayers/:id",
    noStore,
    authenticate,
    asyncHandler(async (req, res) =>
      res.json(
        success(
          req,
          await personalPrayers.update(
            id(req.params.id),
            req.body,
            req.actor.userId,
          ),
        ),
      ),
    ),
  );
  router.delete(
    "/me/personal-prayers/:id",
    noStore,
    authenticate,
    asyncHandler(async (req, res) => {
      await personalPrayers.remove(id(req.params.id), req.actor.userId);
      res.status(204).end();
    }),
  );
}

router.get(
  "/library/tags",
  publicCache(60),
  asyncHandler(async (req, res) => {
    assertQuery(req.query);
    res.json(success(req, await tags.listTags()));
  }),
);
router.get(
  "/library/categories",
  publicCache(60),
  asyncHandler(async (req, res) =>
    res.json(success(req, await library.listCategories())),
  ),
);
router.get(
  "/library/books",
  publicCache(60),
  asyncHandler(async (req, res) => {
    const pagination = parseQuery(req.query, {
      filters: ["q", "category", "tagId", "readers"],
      sorts: ["publishedAt", "name", "createdAt"],
      defaultSort: "publishedAt",
    });
    sendList(
      req,
      res,
      await library.listPublishedBooks(req.query, pagination),
      pagination,
    );
  }),
);
router.post(
  "/library/books/:id/read",
  noStore,
  authenticate,
  rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    key: (req) => "book:" + req.actor.userId,
  }),
  asyncHandler(async (req, res) => {
    await library.recordBookRead(id(req.params.id), req.actor.userId);
    res.json(success(req, { recorded: true }));
  }),
);
router.get(
  "/library/books/:id/cover",
  noStore,
  asyncHandler(async (req, res) =>
    res.redirect(302, await library.createCoverUrl(id(req.params.id))),
  ),
);
router.get(
  "/library/books/:id/document",
  noStore,
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await library.createDocumentDownloadUrl(
          id(req.params.id),
          req.query.disposition === "inline" ? "inline" : "attachment",
        ),
      ),
    ),
  ),
);
router.get(
  "/library/books/:id",
  publicCache(60),
  asyncHandler(async (req, res) =>
    res.json(success(req, await library.getPublishedBook(id(req.params.id)))),
  ),
);

router.get(
  "/assets/:id/public-url",
  noStore,
  asyncHandler(async (req, res) =>
    res.json(
      success(req, await library.createAssetPublicUrl(id(req.params.id))),
    ),
  ),
);

router.get(
  "/pages/resolve",
  publicCache(60),
  asyncHandler(async (req, res) => {
    const unknown = Object.keys(req.query).filter(
      (key) => !["domain", "slug"].includes(key),
    );
    if (unknown.length)
      throw require("../../errors/app-error").errors.badRequest(
        "UNKNOWN_FILTER",
        "Неизвестный query-параметр",
      );
    const page = await landingCms.resolvePublishedPage(
      req.query.domain,
      req.query.slug ?? "",
    );
    res.set("ETag", `"${page.checksum}"`);
    res.json(success(req, page));
  }),
);
router.get(
  "/page-revisions/preview",
  noStore,
  asyncHandler(async (req, res) => {
    assertQuery(req.query, ["token"]);
    res.json(
      success(req, await landingCms.consumePreviewToken(req.query.token)),
    );
  }),
);
router.get(
  "/seo/sitemap.xml",
  publicCache(300),
  asyncHandler(async (req, res) => {
    assertQuery(req.query, ["domain"]);
    const xml = await cms.buildSitemap(req.query.domain);
    res.type("application/xml").send(xml);
  }),
);
router.get(
  "/seo/robots.txt",
  publicCache(300),
  asyncHandler(async (req, res) => {
    assertQuery(req.query, ["domain"]);
    const text = await cms.buildRobots(req.query.domain);
    res.type("text/plain").send(text);
  }),
);

router.get(
  "/legal-documents/:code/versions/:version",
  publicCache(300),
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await legal.getPublishedLegalVersion(
          req.params.code,
          req.params.version,
        ),
      ),
    ),
  ),
);
router.get(
  "/legal-documents/:code/versions",
  publicCache(300),
  asyncHandler(async (req, res) => {
    assertQuery(req.query);
    res.json(
      success(req, await legal.listPublishedLegalVersions(req.params.code)),
    );
  }),
);
router.get(
  "/legal-documents/:code",
  publicCache(300),
  asyncHandler(async (req, res) =>
    res.json(
      success(req, await legal.getEffectiveLegalDocument(req.params.code)),
    ),
  ),
);

router.get(
  "/occupations",
  publicCache(300),
  asyncHandler(async (req, res) => {
    assertQuery(req.query);
    res.json(success(req, await occupations.listPublicOccupations()));
  }),
);
router.get(
  "/contact-channels",
  publicCache(60),
  asyncHandler(async (req, res) => {
    assertQuery(req.query);
    res.json(success(req, await channels.listPublicContactChannels()));
  }),
);
router.post(
  "/contact-requests",
  noStore,
  optionalAuthenticate,
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    key: (req) => `${req.actor?.userId ?? "anonymous"}:${req.ip}`,
  }),
  asyncHandler(async (req, res) => {
    const result = await requests.createContactRequest(req.body, {
      actor: req.actor ?? null,
      ip: req.ip,
      idempotencyKey: req.get("idempotency-key"),
    });
    res
      .status(result.statusCode)
      .json(
        success(
          req,
          result.response,
          result.replay ? { idempotentReplay: true } : {},
        ),
      );
  }),
);

router.get(
  "/me/contact-requests",
  noStore,
  authenticate,
  asyncHandler(async (req, res) => {
    const pagination = parseQuery(req.query, {
      filters: [],
      sorts: ["createdAt"],
      defaultSort: "createdAt",
    });
    sendList(
      req,
      res,
      await requests.listOwnRequests(req.actor.userId, pagination),
      pagination,
    );
  }),
);
router.get(
  "/me/contact-requests/:id",
  noStore,
  authenticate,
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await requests.getOwnRequest(id(req.params.id), req.actor.userId),
      ),
    ),
  ),
);

module.exports = router;
