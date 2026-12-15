const asyncHandler = require("../../utils/async-handler");
const { success } = require("../../utils/json");
const { parseQuery } = require("../../utils/query");
const { id, only } = require("../../utils/validation");
const { authorize } = require("../../middleware/authorize");
const templates = require("../../services/email-template-service");
const { sendList } = require("./admin-shared");

module.exports = function registerTemplates(router) {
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
          success(
            req,
            await templates.createEmailTemplate(req.body, req.actor),
          ),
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
          await templates.previewTemplate(
            id(req.params.id),
            req.body.variables,
          ),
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
};
