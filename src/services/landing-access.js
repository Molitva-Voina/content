const { errors } = require("../errors/app-error");

const landingPermission = "content.landing.manage";
const landingSlug = "landing";

function requireLandingPermission(actor) {
  if (!actor.permissions.has(landingPermission))
    throw errors.forbidden(
      "PERMISSION_DENIED",
      "Требуется право на редактирование лендинга",
    );
}

function checkLandingPage(actor, slug) {
  if (slug === landingSlug) requireLandingPermission(actor);
}

module.exports = {
  landingPermission,
  landingSlug,
  requireLandingPermission,
  checkLandingPage,
};
