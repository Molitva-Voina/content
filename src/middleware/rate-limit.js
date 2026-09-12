const { errors } = require("../errors/app-error");
const settings = require("../config/settings");

const buckets = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets)
    if (bucket.resetAt <= now) buckets.delete(key);
}, 60000).unref();

const rateLimit =
  ({
    windowMs = 60000,
    max = 100,
    key = (req) => req.ip,
    backend = "memory",
  }) =>
  (req, res, next) => {
    // Production traffic is limited by the shared API gateway. Memory is only a
    // development/test fallback and must not be selected by production validation.
    if (backend === "gateway") return next();
    const id = `${req.route?.path ?? req.path}:${key(req)}`;
    const now = Date.now();
    let bucket = buckets.get(id);
    if (!bucket || bucket.resetAt <= now)
      bucket = { count: 0, resetAt: now + windowMs };
    bucket.count += 1;
    buckets.set(id, bucket);
    res.set("RateLimit-Limit", String(max));
    res.set("RateLimit-Remaining", String(Math.max(0, max - bucket.count)));
    if (bucket.count > max) return next(errors.tooMany());
    return next();
  };

rateLimit.publicRead = () =>
  rateLimit({
    windowMs: settings.rateLimit.publicReadWindowMs,
    max: settings.rateLimit.publicReadMax,
    backend: settings.rateLimit.publicReadBackend,
    key: (req) => req.ip,
  });

module.exports = rateLimit;
