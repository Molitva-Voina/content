const asyncHandler = require("../../utils/async-handler");
const { success } = require("../../utils/json");
const { parseQuery } = require("../../utils/query");
const { id, only } = require("../../utils/validation");
const { authorize } = require("../../middleware/authorize");
const channels = require("../../services/contact-channel-service");
const occupations = require("../../services/occupation-service");
const requests = require("../../services/contact-request-service");
const { sendList, assertQuery } = require("./admin-shared");

module.exports = function registerContacts(router) {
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
          success(
            req,
            await channels.createContactChannel(req.body, req.actor),
          ),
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
        success(
          req,
          await requests.listContactRequestEvents(id(req.params.id)),
        ),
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
};
