const asyncHandler = require("../../utils/async-handler");
const { success } = require("../../utils/json");
const { parseQuery } = require("../../utils/query");
const { id, only, string } = require("../../utils/validation");
const { errors } = require("../../errors/app-error");
const { authorize } = require("../../middleware/authorize");
const cms = require("../../services/cms-service");
const repo = require("../../repositories/content-repository");
const {
  landingPermission,
  landingSlug,
} = require("../../services/landing-access");
const landingCms = require("../../services/landing-cms-service");
const {
  sendList,
  assertQuery,
  actorContext,
  workflowRoute,
} = require("./admin-shared");

module.exports = function registerPages(router) {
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
      res.json(
        success(req, await cms.getAdminPage(id(req.params.id), req.actor)),
      ),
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
};
