const asyncHandler = require("../../utils/async-handler");
const { success } = require("../../utils/json");
const { pageMeta } = require("../../utils/query");
const { id, only, string } = require("../../utils/validation");
const { errors } = require("../../errors/app-error");
const workflow = require("../../services/workflow-service");

const actorContext = (req) => ({ ...req.actor, requestId: req.id });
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

module.exports = { sendList, assertQuery, actorContext, workflowRoute };
