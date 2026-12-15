const asyncHandler = require("../../utils/async-handler");
const { success } = require("../../utils/json");
const { parseQuery } = require("../../utils/query");
const { id } = require("../../utils/validation");
const { authorize } = require("../../middleware/authorize");
const legal = require("../../services/legal-document-service");
const { sendList, workflowRoute } = require("./admin-shared");

module.exports = function registerLegal(router) {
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
          await legal.updateLegalDocument(
            id(req.params.id),
            req.body,
            req.actor,
          ),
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
};
