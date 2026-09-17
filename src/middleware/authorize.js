const crypto = require("node:crypto");
const settings = require("../config/settings");
const { errors } = require("../errors/app-error");
const { verifyServiceToken } = require("../integrations/service-auth");

const authorize =
  (...required) =>
  (req, _res, next) => {
    if (!req.actor) return next(errors.unauthorized());
    const missing = required.filter(
      (permission) => !req.actor.permissions.has(permission),
    );
    if (missing.length)
      return next(
        errors.forbidden(
          "PERMISSION_DENIED",
          `Требуется permission: ${missing.join(", ")}`,
        ),
      );
    return next();
  };

const authorizeAny =
  (...accepted) =>
  (req, _res, next) => {
    if (!req.actor) return next(errors.unauthorized());
    if (!accepted.some((permission) => req.actor.permissions.has(permission)))
      return next(
        errors.forbidden(
          "PERMISSION_DENIED",
          `Требуется один из permissions: ${accepted.join(", ")}`,
        ),
      );
    return next();
  };

const internal = async (req, _res, next) => {
  try {
    const authorization = req.get("authorization");
    if (Object.keys(settings.auth.internalServiceJwksUrls).length > 0) {
      const match = /^Bearer\s+(.+)$/i.exec(authorization ?? "");
      if (!match)
        throw errors.unauthorized(
          "SERVICE_AUTH_REQUIRED",
          "Требуется service Bearer token",
        );
      req.actor = await verifyServiceToken(match[1]);
      const scopes = String(req.actor.claims.scope ?? "")
        .split(/\s+/)
        .filter(Boolean);
      req.actor.permissions = new Set(["internal", ...scopes]);
      return next();
    }

    // Opaque shared secret is intentionally limited to development/test.
    const supplied =
      req.get("x-service-token") ?? authorization?.replace(/^Bearer\s+/i, "");
    const expected =
      settings.api.nodeEnv === "production"
        ? null
        : settings.auth.internalServiceToken;
    if (!supplied || !expected)
      throw errors.unauthorized(
        "SERVICE_AUTH_REQUIRED",
        "Требуется service token",
      );
    const left = Buffer.from(supplied);
    const right = Buffer.from(expected);
    if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) {
      throw errors.unauthorized(
        "SERVICE_AUTH_INVALID",
        "Невалидный service token",
      );
    }
    req.actor = {
      serviceId: "development-shared-secret",
      permissions: new Set(["internal"]),
    };
    return next();
  } catch (error) {
    return next(error);
  }
};

const requireService = (serviceId, scope) => (req, _res, next) => {
  if (
    req.actor?.serviceId !== "development-shared-secret" &&
    req.actor?.serviceId !== serviceId
  )
    return next(
      errors.forbidden(
        "SERVICE_CALLER_FORBIDDEN",
        `Endpoint доступен только сервису ${serviceId}`,
      ),
    );
  if (
    req.actor.serviceId !== "development-shared-secret" &&
    !req.actor.permissions.has(scope)
  )
    return next(
      errors.forbidden("SERVICE_SCOPE_REQUIRED", `Требуется scope ${scope}`),
    );
  return next();
};

module.exports = { authorize, authorizeAny, internal, requireService };
