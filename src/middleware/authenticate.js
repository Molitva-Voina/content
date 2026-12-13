const { authenticateToken } = require("../integrations/identity-client");
const { errors } = require("../errors/app-error");

const extract = (req) => {
  const header = req.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match)
    throw errors.unauthorized(
      "AUTH_INVALID",
      "Некорректный Authorization header",
    );
  return match[1];
};

async function authenticate(req, _res, next) {
  try {
    const token = extract(req);
    if (!token) throw errors.unauthorized();
    const readsPageDrafts = /^\/(pages|page-revisions)(?:\/|$)/.test(req.path);
    const fresh =
      readsPageDrafts || !["GET", "HEAD", "OPTIONS"].includes(req.method);
    req.actor = await authenticateToken(token, { fresh });
    if (req.log)
      req.log = req.log.child({ userId: req.actor.userId.toString() });
    next();
  } catch (error) {
    next(error);
  }
}

async function optionalAuthenticate(req, _res, next) {
  try {
    const token = extract(req);
    if (token) {
      req.actor = await authenticateToken(token);
      if (req.log)
        req.log = req.log.child({ userId: req.actor.userId.toString() });
    }
    next();
  } catch (error) {
    next(error);
  }
}

module.exports = { authenticate, optionalAuthenticate };
