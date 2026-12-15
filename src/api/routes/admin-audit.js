const asyncHandler = require("../../utils/async-handler");
const { success } = require("../../utils/json");
const { parseQuery } = require("../../utils/query");
const { id } = require("../../utils/validation");
const { authorize } = require("../../middleware/authorize");
const audit = require("../../services/audit-service");
const { sendList } = require("./admin-shared");

module.exports = function registerAudit(router) {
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
};
