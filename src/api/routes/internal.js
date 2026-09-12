const express = require("express");
const asyncHandler = require("../../utils/async-handler");
const { success } = require("../../utils/json");
const { internal } = require("../../middleware/authorize");
const { noStore } = require("../../middleware/cache");
const templates = require("../../services/email-template-service");
const { only } = require("../../utils/validation");
const { requireService } = require("../../middleware/authorize");

const router = express.Router();
router.use(noStore, internal);
router.get(
  "/email-templates/:code",
  requireService("notifications", "content:notification-template:render"),
  asyncHandler(async (req, res) =>
    res.json(
      success(req, await templates.getActiveTemplateByCode(req.params.code)),
    ),
  ),
);
router.post(
  "/email-templates/:code/render",
  requireService("notifications", "content:notification-template:render"),
  asyncHandler(async (req, res) => {
    only(req.body, ["locale", "expectedVersion", "variables"]);
    res.json(
      success(
        req,
        await templates.renderEmailTemplate(req.params.code, req.body),
      ),
    );
  }),
);
router.post(
  "/notification-templates/:code/render",
  requireService("notifications", "content:notification-template:render"),
  asyncHandler(async (req, res) => {
    only(req.body, ["locale", "expectedVersion", "variables"]);
    res.json(
      success(
        req,
        await templates.renderEmailTemplate(req.params.code, req.body),
      ),
    );
  }),
);

module.exports = router;
