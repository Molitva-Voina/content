const express = require("express");
const asyncHandler = require("../../utils/async-handler");
const { success } = require("../../utils/json");
const { parseQuery, pageMeta } = require("../../utils/query");
const { id, only, string } = require("../../utils/validation");
const { errors } = require("../../errors/app-error");
const { authenticate } = require("../../middleware/authenticate");
const { authorize, authorizeAny } = require("../../middleware/authorize");
const { noStore } = require("../../middleware/cache");
const rateLimit = require("../../middleware/rate-limit");
const prayers = require("../../services/prayer-catalog-service");
const prayerFiles = require("../../services/prayer-file-import-service");
const workflow = require("../../services/workflow-service");
const tags = require("../../services/catalog-tags");
const library = require("../../services/library-service");
const cms = require("../../services/cms-service");
const repo = require("../../repositories/content-repository");
const {
  landingPermission,
  landingSlug,
} = require("../../services/landing-access");
const landingCms = require("../../services/landing-cms-service");
const legal = require("../../services/legal-document-service");
const channels = require("../../services/contact-channel-service");
const occupations = require("../../services/occupation-service");
const requests = require("../../services/contact-request-service");
const templates = require("../../services/email-template-service");
const audit = require("../../services/audit-service");

const router = express.Router();
const prayerImportFile = express.raw({ type: () => true, limit: "16mb" });
const actorContext = (req) => ({ ...req.actor, requestId: req.id });
router.use(
  noStore,
  authenticate,
  rateLimit({
    windowMs: 60000,
    max: 300,
    key: (req) => req.actor?.userId?.toString() ?? req.ip,
  }),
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
    throw errors.badRequest(
      "UNKNOWN_FILTER",
      "Неизвестный query-параметр",
      unknown.map((field) => ({ field })),
    );
};
const workflowRoute = (entityType) =>
  asyncHandler(async (req, res) => {
    only(req.body, ["action", "comment"]);
    const action = string(req.body.action, "action", {
      required: true,
      max: 20,
      pattern: /^(submit|reject|publish|archive|restore)$/,
    });
    const comment = string(req.body.comment, "comment", {
      max: 5000,
      nullable: true,
    });
    res.json(
      success(
        req,
        await workflow.transitionEntity(
          entityType,
          id(req.params.id),
          action,
          comment,
          req.actor,
        ),
      ),
    );
  });

// Prayer categories
router.get(
  "/prayer-categories",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) => {
    const pagination = parseQuery(req.query, {
      filters: ["status", "q"],
      sorts: ["updatedAt", "createdAt", "name", "sortOrder"],
    });
    sendList(
      req,
      res,
      await prayers.listAdminCategories(req.query, pagination),
      pagination,
    );
  }),
);
router.get(
  "/prayer-categories/:id",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) =>
    res.json(success(req, await prayers.getAdminCategory(id(req.params.id)))),
  ),
);
router.post(
  "/prayer-categories",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) =>
    res
      .status(201)
      .json(
        success(req, await prayers.createPrayerCategory(req.body, req.actor)),
      ),
  ),
);
router.patch(
  "/prayer-categories/:id",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await prayers.updatePrayerCategory(
          id(req.params.id),
          req.body,
          req.actor,
        ),
      ),
    ),
  ),
);
router.post(
  "/prayer-categories/reorder",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) => {
    only(req.body, ["items"]);
    res.json(
      success(req, {
        updated: await prayers.reorderPrayerCategories(
          req.body.items,
          req.actor,
        ),
      }),
    );
  }),
);
router.post(
  "/prayer-categories/:id/workflow",
  authorize("content.catalog.manage"),
  workflowRoute("PRAYER_CATEGORY"),
);
router.delete(
  "/prayer-categories/:id",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) => {
    await prayers.deletePrayerCategory(id(req.params.id), req.actor);
    res.status(204).end();
  }),
);

// Prayer texts
router.get(
  "/prayers",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) => {
    const pagination = parseQuery(req.query, {
      filters: ["status", "categoryId", "q"],
      sorts: ["updatedAt", "createdAt", "name", "sortOrder"],
    });
    sendList(
      req,
      res,
      await prayers.listAdminPrayers(req.query, pagination),
      pagination,
    );
  }),
);
router.get(
  "/prayers/:id",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) =>
    res.json(success(req, await prayers.getAdminPrayer(id(req.params.id)))),
  ),
);
router.post(
  "/prayers",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) =>
    res
      .status(201)
      .json(success(req, await prayers.createPrayer(req.body, req.actor))),
  ),
);
router.post(
  "/prayers/import",
  authorize("content.catalog.manage"),
  prayerImportFile,
  asyncHandler(async (req, res) => {
    assertQuery(req.query, [
      "sourceFilename",
      "sourceKey",
      "mode",
      "publicationPolicy",
      "dryRun",
    ]);
    if (
      req.query.dryRun !== undefined &&
      !["true", "false"].includes(String(req.query.dryRun))
    )
      throw errors.badRequest(
        "VALIDATION_FAILED",
        "dryRun должен быть true или false",
      );
    const result = await prayerFiles.importFile(
      req.body,
      {
        declaredMime: req
          .get("content-type")
          ?.split(";", 1)[0]
          .trim()
          .toLowerCase(),
        sourceFilename: req.query.sourceFilename,
        sourceKey: req.query.sourceKey,
        mode: req.query.mode,
        publicationPolicy: req.query.publicationPolicy,
        dryRun: String(req.query.dryRun) === "true",
        idempotencyKey: req.get("idempotency-key"),
      },
      req.actor,
    );
    res.status(result.replay ? 200 : 201).json(success(req, result));
  }),
);
router.get(
  "/prayer-import-runs",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) => {
    const pagination = parseQuery(req.query, {
      filters: ["status", "sourceKey", "dryRun"],
      sorts: ["createdAt"],
      defaultSort: "createdAt",
      defaultOrder: "desc",
    });
    sendList(
      req,
      res,
      await prayers.listPrayerImportRuns(req.query, pagination),
      pagination,
    );
  }),
);
router.get(
  "/prayer-import-runs/:runId",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) => {
    const runId = string(req.params.runId, "runId", {
      required: true,
      pattern:
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    });
    res.json(success(req, await prayers.getPrayerImportRun(runId)));
  }),
);
router.post(
  "/prayers/workflow",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) => {
    only(req.body, ["ids", "action"]);
    if (
      !Array.isArray(req.body.ids) ||
      !req.body.ids.length ||
      req.body.ids.length > 200
    )
      throw errors.badRequest(
        "WORKFLOW_ENTITY_IDS_INVALID",
        "ids должен содержать от 1 до 200 молитв",
      );
    const entityIds = req.body.ids.map((value, index) =>
      id(value, `ids[${index}]`),
    );
    const action = string(req.body.action, "action", {
      required: true,
      max: 20,
      pattern: /^(submit|publish|archive|restore)$/,
    });
    const items = await workflow.transitionEntities(
      "PRAYER_TEXT",
      entityIds,
      action,
      null,
      req.actor,
    );
    res.json(success(req, { updated: items.length }));
  }),
);
router.patch(
  "/prayers/:id",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await prayers.updatePrayer(id(req.params.id), req.body, req.actor),
      ),
    ),
  ),
);
router.post(
  "/prayers/reorder",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) => {
    only(req.body, ["items"]);
    res.json(
      success(req, {
        updated: await prayers.reorderPrayers(req.body.items, req.actor),
      }),
    );
  }),
);
router.post(
  "/prayers/:id/workflow",
  authorize("content.catalog.manage"),
  workflowRoute("PRAYER_TEXT"),
);
router.delete(
  "/prayers/:id",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) => {
    await prayers.deletePrayer(id(req.params.id), req.actor);
    res.status(204).end();
  }),
);

// Shared catalog for prayers, books and communities
router.post(
  "/library/tags",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) => {
    res.status(201).json(success(req, await tags.createTag(req.body, req.actor)));
  }),
);

// Library and assets
router.get(
  "/library/categories",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) => res.json(success(req, await library.listCategories({ admin: true })))),
);
router.post(
  "/library/categories",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) => res.status(201).json(success(req, await library.createCategory(req.body)))),
);
router.patch(
  "/library/categories/:id",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) => res.json(success(req, await library.updateCategory(id(req.params.id), req.body)))),
);
router.delete(
  "/library/categories/:id",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) => {
    await library.deleteCategory(id(req.params.id));
    res.status(204).end();
  }),
);
router.get(
  "/library/books",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) => {
    const pagination = parseQuery(req.query, {
      filters: ["status", "q"],
      sorts: ["updatedAt", "createdAt", "name"],
    });
    sendList(
      req,
      res,
      await library.listAdminBooks(req.query, pagination),
      pagination,
    );
  }),
);
router.get(
  "/library/books/:id",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) =>
    res.json(success(req, await library.getAdminBook(id(req.params.id)))),
  ),
);
router.post(
  "/library/books",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) =>
    res
      .status(201)
      .json(success(req, await library.createBook(req.body, req.actor))),
  ),
);
router.patch(
  "/library/books/:id",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await library.updateBook(id(req.params.id), req.body, req.actor),
      ),
    ),
  ),
);
router.post(
  "/library/books/:id/workflow",
  authorize("content.catalog.manage"),
  workflowRoute("LIBRARY_BOOK"),
);
router.delete(
  "/library/books/:id",
  authorize("content.catalog.manage"),
  asyncHandler(async (req, res) => {
    await library.deleteBook(id(req.params.id), req.actor);
    res.status(204).end();
  }),
);
router.post(
  "/assets/upload-sessions",
  authorizeAny(
    "content.catalog.manage",
    "content.cms.manage",
    landingPermission,
  ),
  rateLimit({
    windowMs: 60000,
    max: 120,
    key: (req) => req.actor.userId.toString(),
  }),
  asyncHandler(async (req, res) =>
    res
      .status(201)
      .json(
        success(req, await library.createUploadSession(req.body, req.actor)),
      ),
  ),
);
router.post(
  "/assets/upload-sessions/:uploadId/complete",
  authorizeAny(
    "content.catalog.manage",
    "content.cms.manage",
    landingPermission,
  ),
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await library.completeUploadSession(
          req.params.uploadId,
          req.get("idempotency-key"),
          actorContext(req),
        ),
      ),
    ),
  ),
);
router.get(
  "/assets/:id",
  authorizeAny("content.catalog.manage", "content.cms.manage"),
  asyncHandler(async (req, res) =>
    res.json(success(req, await library.getAsset(id(req.params.id)))),
  ),
);
router.delete(
  "/assets/:id",
  authorizeAny("content.catalog.manage", "content.cms.manage"),
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await library.softDeleteAsset(id(req.params.id), actorContext(req)),
      ),
    ),
  ),
);

// The same revision API also serves ordinary CMS pages.
const authorizeRevision =
  (...cmsPermissions) =>
  async (req, res, next) => {
    const permissions = req.actor.permissions;
    if (
      !permissions.has(landingPermission) &&
      !cmsPermissions.every((permission) => permissions.has(permission))
    )
      return next(
        errors.forbidden(
          "PERMISSION_DENIED",
          "Нет доступа к редактору страницы",
        ),
      );
    const page = req.params.pageId
      ? await repo.findUnique("page", {
          where: { id: id(req.params.pageId) },
          select: { slug: true },
        })
      : (
          await repo.findUnique("pageRevision", {
            where: { id: id(req.params.revisionId) },
            select: { page: { select: { slug: true } } },
          })
        )?.page;
    if (!page)
      throw errors.notFound(
        req.params.pageId ? "PAGE_NOT_FOUND" : "PAGE_REVISION_NOT_FOUND",
        "Страница или ревизия не найдена",
      );
    return authorize(
      ...(page.slug === landingSlug ? [landingPermission] : cmsPermissions),
    )(req, res, next);
  };

router.post(
  "/pages/landing/ensure",
  authorize(landingPermission),
  asyncHandler(async (req, res) => {
    only(req.body, ["domain"]);
    res.json(
      success(req, await cms.ensureLandingPage(req.body.domain, req.actor)),
    );
  }),
);

// Page types, domains, pages
router.get(
  "/pages/:pageId/editor",
  authorizeRevision("content.cms.manage"),
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await landingCms.getEditor(id(req.params.pageId), actorContext(req)),
      ),
    ),
  ),
);
router.get(
  "/pages/:pageId/revisions",
  authorizeRevision("content.cms.manage"),
  asyncHandler(async (req, res) =>
    res.json(
      success(req, await landingCms.listRevisions(id(req.params.pageId))),
    ),
  ),
);
router.post(
  "/pages/:pageId/revisions",
  authorizeRevision("content.cms.manage"),
  asyncHandler(async (req, res) =>
    res
      .status(201)
      .json(
        success(
          req,
          await landingCms.createDraft(
            id(req.params.pageId),
            actorContext(req),
          ),
        ),
      ),
  ),
);
router.patch(
  "/page-revisions/:revisionId",
  authorizeRevision("content.cms.manage"),
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await landingCms.updateRevision(
          id(req.params.revisionId),
          req.body,
          actorContext(req),
        ),
      ),
    ),
  ),
);
router.post(
  "/page-revisions/:revisionId/validate",
  authorizeRevision("content.cms.manage"),
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await landingCms.validateRevision(id(req.params.revisionId)),
      ),
    ),
  ),
);
router.post(
  "/page-revisions/:revisionId/submit",
  authorizeRevision("content.cms.manage"),
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await landingCms.submitRevision(
          id(req.params.revisionId),
          actorContext(req),
        ),
      ),
    ),
  ),
);
router.post(
  "/page-revisions/:revisionId/reject",
  authorizeRevision("content.review"),
  asyncHandler(async (req, res) => {
    only(req.body, ["comment"]);
    res.json(
      success(
        req,
        await landingCms.rejectRevision(
          id(req.params.revisionId),
          string(req.body.comment, "comment", { required: true, max: 5000 }),
          actorContext(req),
        ),
      ),
    );
  }),
);
router.post(
  "/page-revisions/:revisionId/publish",
  authorizeRevision("content.publish"),
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await landingCms.publishRevision(
          id(req.params.revisionId),
          actorContext(req),
        ),
      ),
    ),
  ),
);
router.post(
  "/page-revisions/:revisionId/publish-update",
  authorizeRevision("content.cms.manage", "content.publish"),
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await landingCms.publishRevisionUpdate(
          id(req.params.revisionId),
          req.body,
          actorContext(req),
        ),
      ),
    ),
  ),
);
router.post(
  "/page-revisions/:revisionId/preview-token",
  authorizeRevision("content.cms.manage"),
  asyncHandler(async (req, res) =>
    res
      .status(201)
      .json(
        success(
          req,
          await landingCms.createPreviewToken(id(req.params.revisionId)),
        ),
      ),
  ),
);
router.post(
  "/pages/:pageId/rollback",
  authorizeRevision("content.publish"),
  asyncHandler(async (req, res) => {
    only(req.body, ["revisionId"]);
    res
      .status(201)
      .json(
        success(
          req,
          await landingCms.rollback(
            id(req.params.pageId),
            id(req.body.revisionId, "revisionId"),
            actorContext(req),
          ),
        ),
      );
  }),
);

router.get(
  "/page-types",
  authorize("content.cms.manage"),
  asyncHandler(async (req, res) => {
    assertQuery(req.query);
    res.json(success(req, await cms.listPageTypes()));
  }),
);
router.post(
  "/page-types",
  authorize("content.cms.manage"),
  asyncHandler(async (req, res) =>
    res
      .status(201)
      .json(success(req, await cms.createPageType(req.body, req.actor))),
  ),
);
router.patch(
  "/page-types/:id",
  authorize("content.cms.manage"),
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await cms.updatePageType(id(req.params.id), req.body, req.actor),
      ),
    ),
  ),
);
router.delete(
  "/page-types/:id",
  authorize("content.cms.manage"),
  asyncHandler(async (req, res) => {
    await cms.deletePageType(id(req.params.id));
    res.status(204).end();
  }),
);
router.get(
  "/seo-domains",
  authorize("content.cms.manage"),
  asyncHandler(async (req, res) => {
    assertQuery(req.query);
    res.json(success(req, await cms.listSeoDomains()));
  }),
);
router.get(
  "/seo-domains/:id",
  authorize("content.cms.manage"),
  asyncHandler(async (req, res) =>
    res.json(success(req, await cms.getSeoDomain(id(req.params.id)))),
  ),
);
router.post(
  "/seo-domains",
  authorize("content.cms.manage"),
  asyncHandler(async (req, res) =>
    res
      .status(201)
      .json(success(req, await cms.createSeoDomain(req.body, req.actor))),
  ),
);
router.patch(
  "/seo-domains/:id",
  authorize("content.cms.manage"),
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await cms.updateSeoDomain(id(req.params.id), req.body, req.actor),
      ),
    ),
  ),
);
router.delete(
  "/seo-domains/:id",
  authorize("content.cms.manage", "content.publish"),
  asyncHandler(async (req, res) => {
    only(req.body, ["confirmDomainName"]);
    await cms.deleteSeoDomain(
      id(req.params.id),
      req.body.confirmDomainName,
      req.actor,
    );
    res.status(204).end();
  }),
);
router.get(
  "/pages",
  authorize("content.cms.manage"),
  asyncHandler(async (req, res) => {
    const pagination = parseQuery(req.query, {
      filters: ["domainId", "pageTypeId", "status", "q"],
      sorts: ["updatedAt", "createdAt", "title", "slug"],
    });
    sendList(
      req,
      res,
      await cms.listAdminPages(req.query, pagination, req.actor),
      pagination,
    );
  }),
);
router.get(
  "/pages/:id/preview",
  authorize("content.cms.manage"),
  asyncHandler(async (req, res) =>
    res.json(
      success(req, await cms.renderPagePreview(id(req.params.id), req.actor)),
    ),
  ),
);
router.get(
  "/pages/:id",
  authorize("content.cms.manage"),
  asyncHandler(async (req, res) =>
    res.json(success(req, await cms.getAdminPage(id(req.params.id), req.actor))),
  ),
);
router.post(
  "/pages",
  authorize("content.cms.manage"),
  asyncHandler(async (req, res) =>
    res
      .status(201)
      .json(success(req, await cms.createPage(req.body, req.actor))),
  ),
);
router.patch(
  "/pages/:id",
  authorize("content.cms.manage"),
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await cms.updatePage(id(req.params.id), req.body, req.actor),
      ),
    ),
  ),
);
router.post(
  "/pages/:id/workflow",
  authorize("content.cms.manage"),
  workflowRoute("PAGE"),
);
router.delete(
  "/pages/:id",
  authorize("content.cms.manage"),
  asyncHandler(async (req, res) => {
    await cms.deletePage(id(req.params.id), req.actor);
    res.status(204).end();
  }),
);

// Legal documents
router.get(
  "/legal-documents",
  authorize("content.legal.manage"),
  asyncHandler(async (req, res) => {
    const pagination = parseQuery(req.query, {
      filters: ["code", "status"],
      sorts: ["updatedAt", "createdAt", "effectiveAt", "code"],
    });
    sendList(
      req,
      res,
      await legal.listAdminLegal(req.query, pagination),
      pagination,
    );
  }),
);
router.get(
  "/legal-documents/:id",
  authorize("content.legal.manage"),
  asyncHandler(async (req, res) =>
    res.json(success(req, await legal.getAdminLegal(id(req.params.id)))),
  ),
);
router.post(
  "/legal-documents",
  authorize("content.legal.manage"),
  asyncHandler(async (req, res) =>
    res
      .status(201)
      .json(
        success(
          req,
          await legal.createLegalDocumentVersion(req.body, req.actor),
        ),
      ),
  ),
);
router.patch(
  "/legal-documents/:id",
  authorize("content.legal.manage"),
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await legal.updateLegalDocument(id(req.params.id), req.body, req.actor),
      ),
    ),
  ),
);
router.post(
  "/legal-documents/:id/workflow",
  authorize("content.legal.manage"),
  workflowRoute("LEGAL_DOCUMENT"),
);
router.delete(
  "/legal-documents/:id",
  authorize("content.legal.manage"),
  asyncHandler(async (req, res) => {
    await legal.deleteLegalDocument(id(req.params.id), req.actor);
    res.status(204).end();
  }),
);

// Contact channels and request queue
router.get(
  "/contact-channels",
  authorize("content.contacts.manage"),
  asyncHandler(async (req, res) => {
    assertQuery(req.query);
    res.json(success(req, await channels.listAdminContactChannels()));
  }),
);
router.post(
  "/contact-channels",
  authorize("content.contacts.manage"),
  asyncHandler(async (req, res) =>
    res
      .status(201)
      .json(
        success(req, await channels.createContactChannel(req.body, req.actor)),
      ),
  ),
);
router.patch(
  "/contact-channels/:id",
  authorize("content.contacts.manage"),
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await channels.updateContactChannel(
          id(req.params.id),
          req.body,
          req.actor,
        ),
      ),
    ),
  ),
);
router.post(
  "/contact-channels/reorder",
  authorize("content.contacts.manage"),
  asyncHandler(async (req, res) => {
    only(req.body, ["items"]);
    res.json(
      success(req, {
        updated: await channels.reorderContactChannels(
          req.body.items,
          req.actor,
        ),
      }),
    );
  }),
);
router.delete(
  "/contact-channels/:id",
  authorize("content.contacts.manage"),
  asyncHandler(async (req, res) => {
    await channels.deleteContactChannel(id(req.params.id));
    res.status(204).end();
  }),
);
router.get(
  "/contact-requests",
  authorize("content.requests.manage"),
  asyncHandler(async (req, res) => {
    const pagination = parseQuery(req.query, {
      filters: ["status", "assignee", "q", "dateFrom", "dateTo"],
      sorts: ["createdAt", "updatedAt", "status"],
    });
    sendList(
      req,
      res,
      await requests.listContactRequestQueue(req.query, pagination),
      pagination,
    );
  }),
);
router.get(
  "/contact-requests/:id/events",
  authorize("content.requests.manage", "content.audit.read"),
  asyncHandler(async (req, res) =>
    res.json(
      success(req, await requests.listContactRequestEvents(id(req.params.id))),
    ),
  ),
);
router.get(
  "/contact-requests/:id",
  authorize("content.requests.manage"),
  asyncHandler(async (req, res) =>
    res.json(success(req, await requests.getAdminRequest(id(req.params.id)))),
  ),
);
router.post(
  "/contact-requests/:id/assign",
  authorize("content.requests.manage"),
  asyncHandler(async (req, res) => {
    only(req.body, ["assigneeId"]);
    res.json(
      success(
        req,
        await requests.assignContactRequest(
          id(req.params.id),
          id(req.body.assigneeId, "assigneeId"),
          req.actor,
        ),
      ),
    );
  }),
);
router.post(
  "/contact-requests/:id/unassign",
  authorize("content.requests.manage"),
  asyncHandler(async (req, res) => {
    only(req.body, []);
    res.json(
      success(
        req,
        await requests.unassignContactRequest(id(req.params.id), req.actor),
      ),
    );
  }),
);
router.post(
  "/contact-requests/:id/status",
  authorize("content.requests.manage"),
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await requests.transitionContactRequest(
          id(req.params.id),
          req.body,
          req.actor,
        ),
      ),
    ),
  ),
);

// Occupations
router.get(
  "/occupations",
  authorize("content.contacts.manage"),
  asyncHandler(async (req, res) => {
    assertQuery(req.query);
    res.json(success(req, await occupations.listAdminOccupations()));
  }),
);
router.post(
  "/occupations",
  authorize("content.contacts.manage"),
  asyncHandler(async (req, res) =>
    res
      .status(201)
      .json(
        success(req, await occupations.createOccupation(req.body, req.actor)),
      ),
  ),
);
router.patch(
  "/occupations/:id",
  authorize("content.contacts.manage"),
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await occupations.updateOccupation(
          id(req.params.id),
          req.body,
          req.actor,
        ),
      ),
    ),
  ),
);

// Email templates and audit
router.get(
  "/email-templates",
  authorize("content.templates.manage"),
  asyncHandler(async (req, res) => {
    const pagination = parseQuery(req.query, {
      filters: ["isActive"],
      sorts: ["updatedAt", "createdAt", "code", "name"],
    });
    sendList(
      req,
      res,
      await templates.listTemplates(req.query, pagination),
      pagination,
    );
  }),
);
router.get(
  "/email-templates/:id",
  authorize("content.templates.manage"),
  asyncHandler(async (req, res) =>
    res.json(success(req, await templates.getTemplate(id(req.params.id)))),
  ),
);
router.post(
  "/email-templates",
  authorize("content.templates.manage"),
  asyncHandler(async (req, res) =>
    res
      .status(201)
      .json(
        success(req, await templates.createEmailTemplate(req.body, req.actor)),
      ),
  ),
);
router.patch(
  "/email-templates/:id",
  authorize("content.templates.manage"),
  asyncHandler(async (req, res) =>
    res.json(
      success(
        req,
        await templates.updateEmailTemplate(
          id(req.params.id),
          req.body,
          req.actor,
        ),
      ),
    ),
  ),
);
router.post(
  "/email-templates/:id/preview",
  authorize("content.templates.manage"),
  asyncHandler(async (req, res) => {
    only(req.body, ["variables"]);
    res.json(
      success(
        req,
        await templates.previewTemplate(id(req.params.id), req.body.variables),
      ),
    );
  }),
);
router.post(
  "/email-templates/:id/test-send",
  authorize("content.templates.manage"),
  asyncHandler(async (req, res) => {
    only(req.body, ["recipient", "variables"]);
    res
      .status(202)
      .json(
        success(
          req,
          await templates.sendTemplateTest(
            id(req.params.id),
            req.body.recipient,
            req.body.variables,
            req.actor,
          ),
        ),
      );
  }),
);
router.delete(
  "/email-templates/:id",
  authorize("content.templates.manage"),
  asyncHandler(async (req, res) => {
    await templates.deleteEmailTemplate(id(req.params.id), req.actor);
    res.status(204).end();
  }),
);
router.get(
  "/workflow-events",
  authorize("content.audit.read"),
  asyncHandler(async (req, res) => {
    const pagination = parseQuery(req.query, {
      filters: [
        "entityType",
        "entityId",
        "actorUserId",
        "action",
        "dateFrom",
        "dateTo",
      ],
      sorts: ["createdAt"],
      defaultSort: "createdAt",
    });
    sendList(
      req,
      res,
      await audit.listWorkflowEvents(req.query, pagination),
      pagination,
    );
  }),
);
router.get(
  "/workflow-events/:id",
  authorize("content.audit.read"),
  asyncHandler(async (req, res) =>
    res.json(success(req, await audit.getWorkflowEvent(id(req.params.id)))),
  ),
);

module.exports = router;
