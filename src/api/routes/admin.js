const express = require("express");
const { authenticate } = require("../../middleware/authenticate");
const { noStore } = require("../../middleware/cache");
const rateLimit = require("../../middleware/rate-limit");

const router = express.Router();
router.use(
  noStore,
  authenticate,
  rateLimit({
    windowMs: 60000,
    max: 300,
    key: (req) => req.actor?.userId?.toString() ?? req.ip,
  }),
);

require("./admin-catalog")(router);
require("./admin-library")(router);
require("./admin-pages")(router);
require("./admin-legal")(router);
require("./admin-contacts")(router);
require("./admin-templates")(router);
require("./admin-audit")(router);

module.exports = router;
