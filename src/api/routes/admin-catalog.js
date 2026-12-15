const express = require("express");
const asyncHandler = require("../../utils/async-handler");
const { success } = require("../../utils/json");
const { parseQuery } = require("../../utils/query");
const { id, only, string } = require("../../utils/validation");
const { errors } = require("../../errors/app-error");
const { authorize } = require("../../middleware/authorize");
const prayers = require("../../services/prayer-catalog-service");
const prayerFiles = require("../../services/prayer-file-import-service");
const workflow = require("../../services/workflow-service");
const { sendList, assertQuery, workflowRoute } = require("./admin-shared");

module.exports = function registerCatalog(router) {
  const prayerImportFile = express.raw({ type: () => true, limit: "16mb" });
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
        !["true", "false"].includes(req.query.dryRun)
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
          dryRun:
            req.query.dryRun === undefined
              ? undefined
              : req.query.dryRun === "true",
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
};
