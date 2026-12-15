const asyncHandler = require("../../utils/async-handler");
const { success } = require("../../utils/json");
const { parseQuery } = require("../../utils/query");
const { id } = require("../../utils/validation");
const { authorize, authorizeAny } = require("../../middleware/authorize");
const rateLimit = require("../../middleware/rate-limit");
const library = require("../../services/library-service");
const { landingPermission } = require("../../services/landing-access");
const { sendList, actorContext, workflowRoute } = require("./admin-shared");

module.exports = function registerLibrary(router) {
  router.get(
    "/library/categories",
    authorize("content.catalog.manage"),
    asyncHandler(async (req, res) =>
      res.json(success(req, await library.listCategories({ admin: true }))),
    ),
  );
  router.post(
    "/library/categories",
    authorize("content.catalog.manage"),
    asyncHandler(async (req, res) =>
      res
        .status(201)
        .json(success(req, await library.createCategory(req.body))),
    ),
  );
  router.patch(
    "/library/categories/:id",
    authorize("content.catalog.manage"),
    asyncHandler(async (req, res) =>
      res.json(
        success(req, await library.updateCategory(id(req.params.id), req.body)),
      ),
    ),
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
};
