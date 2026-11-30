const { errors } = require("../errors/app-error");
const settings = require("../config/settings");
const { prisma } = require("../config/prisma");

const GUEST_SESSION_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const buckets = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets)
    if (bucket.resetAt <= now) buckets.delete(key);
}, 60000).unref();

function ipAddress(req) {
  return req.ip ?? req.socket?.remoteAddress ?? "unknown";
}

function guestSession(req) {
  const candidate =
    req.get?.("x-guest-session-id") ?? req.headers?.["x-guest-session-id"];
  return typeof candidate === "string" && GUEST_SESSION_PATTERN.test(candidate)
    ? candidate.toLowerCase()
    : null;
}

function publicReadDescriptors(req) {
  if (req.actor) {
    return [
      {
        key: `public-read:u:${req.actor.userId}`,
        limit: settings.rateLimit.authenticatedReadMax,
      },
    ];
  }
  const discriminator = guestSession(req) ?? `ip:${ipAddress(req)}`;
  const hasSearch = typeof req.query?.q === "string" && req.query.q.trim();
  return [
    {
      key: `public-read:g:${discriminator}`,
      limit: settings.rateLimit.publicReadMax,
    },
    ...(hasSearch
      ? [
          {
            key: `public-search:g:${discriminator}`,
            limit: settings.rateLimit.publicSearchMax,
          },
        ]
      : []),
    {
      key: `public-read:ip:${ipAddress(req)}`,
      limit: settings.rateLimit.publicReadIpMax,
    },
  ];
}

function consumeMemory(key, windowStart, resetAt) {
  const previous = buckets.get(key);
  const bucket =
    !previous || previous.windowStart !== windowStart
      ? { count: 0, windowStart, resetAt }
      : previous;
  bucket.count += 1;
  buckets.set(key, bucket);
  return bucket.count;
}

async function consumeDatabase(key, windowStart, resetAt) {
  const bucketKey = `${key}:${new Date(windowStart).toISOString()}`;
  const bucket = await prisma.rateLimitBucket.upsert({
    where: { bucketKey },
    create: {
      bucketKey,
      windowStart: new Date(windowStart),
      expiresAt: new Date(resetAt + settings.rateLimit.publicReadWindowMs),
      count: 1,
    },
    update: { count: { increment: 1 } },
    select: { count: true },
  });
  return bucket.count;
}

const rateLimit =
  ({ windowMs = 60000, max = 100, key = (req) => req.ip }) =>
  (req, res, next) => {
    const id = `${req.route?.path ?? req.path}:${key(req)}`;
    const now = Date.now();
    const windowStart = Math.floor(now / windowMs) * windowMs;
    const resetAt = windowStart + windowMs;
    const count = consumeMemory(id, windowStart, resetAt);
    res.set("RateLimit-Limit", String(max));
    res.set("RateLimit-Remaining", String(Math.max(0, max - count)));
    res.set("RateLimit-Reset", String(Math.ceil(resetAt / 1000)));
    if (count > max) {
      res.set(
        "Retry-After",
        String(Math.max(1, Math.ceil((resetAt - now) / 1000))),
      );
      return next(errors.tooMany());
    }
    return next();
  };

rateLimit.publicRead = () => async (req, res, next) => {
  if (settings.rateLimit.publicReadBackend === "gateway") return next();
  const now = Date.now();
  const windowMs = settings.rateLimit.publicReadWindowMs;
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const resetAt = windowStart + windowMs;
  const descriptors = publicReadDescriptors(req);
  try {
    for (const descriptor of descriptors) {
      const count =
        settings.rateLimit.publicReadBackend === "database"
          ? await consumeDatabase(descriptor.key, windowStart, resetAt)
          : consumeMemory(descriptor.key, windowStart, resetAt);
      res.set("RateLimit-Limit", String(descriptor.limit));
      res.set(
        "RateLimit-Remaining",
        String(Math.max(0, descriptor.limit - count)),
      );
      res.set("RateLimit-Reset", String(Math.ceil(resetAt / 1000)));
      if (count > descriptor.limit) {
        res.set(
          "Retry-After",
          String(Math.max(1, Math.ceil((resetAt - now) / 1000))),
        );
        return next(
          errors.tooMany(
            "PUBLIC_READ_RATE_LIMIT_EXCEEDED",
            "Лимит просмотра исчерпан",
          ),
        );
      }
    }
    return next();
  } catch (error) {
    if (error?.statusCode) return next(error);
    return next(
      errors.unavailable(
        "RATE_LIMIT_UNAVAILABLE",
        "Защита от частых запросов временно недоступна",
      ),
    );
  }
};

rateLimit.guestSession = guestSession;
rateLimit.publicReadDescriptors = publicReadDescriptors;

module.exports = rateLimit;
