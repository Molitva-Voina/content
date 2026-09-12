const crypto = require("node:crypto");
const settings = require("../config/settings");
const { errors } = require("../errors/app-error");

const caches = new Map();

const decode = (part) =>
  JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

async function refreshKeys(subject) {
  const url = settings.auth.internalServiceJwksUrls[subject];
  if (!url)
    throw errors.unavailable(
      "SERVICE_AUTH_UNAVAILABLE",
      "Service auth JWKS не настроен",
    );
  let response;
  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw errors.unavailable(
      "SERVICE_AUTH_UNAVAILABLE",
      "Service auth JWKS недоступен",
    );
  }
  if (!response.ok)
    throw errors.unavailable(
      "SERVICE_AUTH_UNAVAILABLE",
      "Service auth JWKS недоступен",
    );
  let body;
  try {
    body = await response.json();
  } catch {
    throw errors.unavailable(
      "SERVICE_AUTH_UNAVAILABLE",
      "Service auth JWKS вернул некорректный ответ",
    );
  }
  caches.set(subject, {
    keys: Array.isArray(body.keys) ? body.keys : [],
    expiresAt: Date.now() + 5 * 60 * 1000,
  });
}

async function findKey(subject, kid) {
  let cache = caches.get(subject) ?? { expiresAt: 0, keys: [] };
  if (cache.expiresAt < Date.now()) {
    await refreshKeys(subject);
    cache = caches.get(subject);
  }
  let key = cache.keys.find((candidate) => candidate.kid === kid);
  if (!key) {
    await refreshKeys(subject);
    cache = caches.get(subject);
    key = cache.keys.find((candidate) => candidate.kid === kid);
  }
  return key;
}

async function verifyServiceToken(token) {
  const parts = token.split(".");
  if (parts.length !== 3)
    throw errors.unauthorized(
      "SERVICE_AUTH_INVALID",
      "Невалидный service token",
    );
  let header;
  let claims;
  try {
    header = decode(parts[0]);
    claims = decode(parts[1]);
  } catch {
    throw errors.unauthorized(
      "SERVICE_AUTH_INVALID",
      "Невалидный service token",
    );
  }
  if (header.alg !== "RS256" || !header.kid) {
    throw errors.unauthorized(
      "SERVICE_AUTH_INVALID",
      "Невалидный алгоритм service token",
    );
  }
  if (
    typeof claims.sub !== "string" ||
    !settings.auth.internalServiceSubjects.includes(claims.sub)
  ) {
    throw errors.unauthorized(
      "SERVICE_AUTH_INVALID",
      "Service token subject не разрешён",
    );
  }
  const jwk = await findKey(claims.sub, header.kid);
  if (!jwk)
    throw errors.unauthorized(
      "SERVICE_AUTH_INVALID",
      "Ключ service token не найден",
    );
  const signature = Buffer.from(parts[2], "base64url");
  const valid = crypto.verify(
    "RSA-SHA256",
    Buffer.from(`${parts[0]}.${parts[1]}`),
    {
      key: crypto.createPublicKey({ key: jwk, format: "jwk" }),
      padding: crypto.constants.RSA_PKCS1_PADDING,
    },
    signature,
  );
  const now = Math.floor(Date.now() / 1000);
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const ttl = claims.exp - claims.iat;
  if (
    !valid ||
    claims.iss !== settings.auth.internalServiceIssuer ||
    !audiences.includes(settings.auth.internalServiceAudience) ||
    !claims.iat ||
    !claims.exp ||
    claims.exp <= now ||
    (claims.nbf && claims.nbf > now) ||
    ttl <= 0 ||
    ttl > settings.auth.internalServiceMaxTtlSeconds ||
    !settings.auth.internalServiceSubjects.includes(claims.sub)
  ) {
    throw errors.unauthorized(
      "SERVICE_AUTH_INVALID",
      "Service token истёк или не предназначен Content",
    );
  }
  return { serviceId: claims.sub, claims };
}

module.exports = { verifyServiceToken };
