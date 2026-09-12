const crypto = require("node:crypto");
const settings = require("../config/settings");
const { errors } = require("../errors/app-error");
const { getIdentityServiceToken } = require("./identity-service-token");

const cache = new Map();
let jwks = { expiresAt: 0, keys: [] };

const decode = (part) =>
  JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
const timingEqual = (a, b) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

async function refreshJwks() {
  if (!settings.auth.jwksUrl) return null;
  let response;
  try {
    response = await fetch(settings.auth.jwksUrl, {
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw errors.unavailable(
      "IDENTITY_UNAVAILABLE",
      "Identity JWKS недоступен",
    );
  }
  if (!response.ok)
    throw errors.unavailable(
      "IDENTITY_UNAVAILABLE",
      "Identity JWKS недоступен",
    );
  let body;
  try {
    body = await response.json();
  } catch {
    throw errors.unavailable(
      "IDENTITY_UNAVAILABLE",
      "Identity JWKS вернул некорректный ответ",
    );
  }
  jwks = {
    keys: Array.isArray(body.keys) ? body.keys : [],
    expiresAt: Date.now() + 5 * 60 * 1000,
  };
  return jwks;
}

async function getJwk(kid) {
  if (!settings.auth.jwksUrl || !kid) return null;
  if (jwks.expiresAt < Date.now()) await refreshJwks();
  let key = jwks.keys.find((candidate) => candidate.kid === kid);
  // Identity may rotate keys before the normal JWKS TTL expires.
  if (!key) {
    await refreshJwks();
    key = jwks.keys.find((candidate) => candidate.kid === kid);
  }
  return key;
}

async function verifyJwt(token) {
  const parts = token.split(".");
  if (parts.length !== 3)
    throw errors.unauthorized("AUTH_INVALID", "Невалидный access token");
  let header;
  let claims;
  try {
    header = decode(parts[0]);
    claims = decode(parts[1]);
  } catch {
    throw errors.unauthorized("AUTH_INVALID", "Невалидный access token");
  }
  const signingInput = `${parts[0]}.${parts[1]}`;
  const signature = Buffer.from(parts[2], "base64url");
  let valid = false;
  if (header.alg === "HS256" && settings.auth.secret) {
    valid = timingEqual(
      signature,
      crypto
        .createHmac("sha256", settings.auth.secret)
        .update(signingInput)
        .digest(),
    );
  } else if (["RS256", "PS256"].includes(header.alg)) {
    const jwk = await getJwk(header.kid);
    if (jwk)
      valid = crypto.verify(
        header.alg === "PS256" ? "RSA-SHA256" : "RSA-SHA256",
        Buffer.from(signingInput),
        {
          key: crypto.createPublicKey({ key: jwk, format: "jwk" }),
          padding:
            header.alg === "PS256"
              ? crypto.constants.RSA_PKCS1_PSS_PADDING
              : crypto.constants.RSA_PKCS1_PADDING,
          saltLength: header.alg === "PS256" ? 32 : undefined,
        },
        signature,
      );
  }
  if (!valid)
    throw errors.unauthorized(
      "AUTH_INVALID",
      "Подпись access token не прошла проверку",
    );
  const now = Math.floor(Date.now() / 1000);
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (
    claims.iss !== settings.auth.issuer ||
    !audiences.includes(settings.auth.audience) ||
    !claims.exp ||
    claims.exp <= now ||
    (claims.nbf && claims.nbf > now) ||
    claims.active === false ||
    ["PENDING", "BLOCKED", "DELETED"].includes(
      String(claims.status ?? "").toUpperCase(),
    ) ||
    claims.deletedAt
  ) {
    throw errors.unauthorized(
      "AUTH_INVALID",
      "Access token истёк или не предназначен этому сервису",
    );
  }
  return claims;
}

const unwrap = (body) => body?.data ?? body;

async function introspect(token, { fresh = false } = {}) {
  if (!settings.auth.introspectionUrl) return null;
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const cached = cache.get(tokenHash);
  if (!fresh && cached?.expiresAt > Date.now()) return cached.value;
  let response;
  try {
    const serviceToken = getIdentityServiceToken(["identity.auth.introspect"]);
    response = await fetch(settings.auth.introspectionUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${serviceToken}`,
      },
      body: JSON.stringify({ token }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw errors.unavailable(
      "IDENTITY_UNAVAILABLE",
      "Identity introspection недоступен",
    );
  }
  if (!response.ok)
    throw errors.unavailable(
      "IDENTITY_UNAVAILABLE",
      "Identity introspection недоступен",
    );
  let body;
  try {
    body = await response.json();
  } catch {
    throw errors.unavailable(
      "IDENTITY_UNAVAILABLE",
      "Identity introspection вернул некорректный ответ",
    );
  }
  const value = unwrap(body);
  const status = String(
    value?.status ?? value?.claims?.status ?? "ACTIVE",
  ).toUpperCase();
  if (!value?.active || status !== "ACTIVE")
    throw errors.unauthorized(
      "TOKEN_INACTIVE",
      "Access token или пользователь неактивен",
    );
  cache.set(tokenHash, {
    value,
    expiresAt: Date.now() + settings.auth.cacheTtlSeconds * 1000,
  });
  return value;
}

async function authenticateToken(token, { fresh = false } = {}) {
  const canVerifyLocally = Boolean(
    settings.auth.secret || settings.auth.jwksUrl,
  );
  const verified = canVerifyLocally ? await verifyJwt(token) : null;
  const current = settings.auth.introspectionUrl
    ? await introspect(token, { fresh })
    : null;
  if (!verified && !current)
    throw errors.unavailable(
      "IDENTITY_UNAVAILABLE",
      "Не настроена проверка access token",
    );
  const claims = {
    ...(verified ?? {}),
    ...(current?.claims ?? {}),
    ...(current ?? {}),
  };
  const subject =
    current?.claims?.sub ??
    current?.sub ??
    current?.userId ??
    verified?.sub ??
    verified?.userId;
  if (!subject || !/^[1-9]\d*$/.test(String(subject)))
    throw errors.unauthorized(
      "TOKEN_SUBJECT_INVALID",
      "В токене отсутствует userId",
    );
  const permissions = Array.isArray(current?.permissions ?? claims.permissions)
    ? (current?.permissions ?? claims.permissions)
    : String(claims.scope ?? "")
        .split(/\s+/)
        .filter(Boolean);
  return { userId: BigInt(subject), permissions: new Set(permissions), claims };
}

async function assertAssignableUser(userId) {
  if (!settings.auth.identityUserCheckUrl) return true;
  const base = settings.auth.identityUserCheckUrl.replace(/\/$/, "");
  const url = `${base}/${encodeURIComponent(String(userId))}/context`;
  let response;
  try {
    const serviceToken = getIdentityServiceToken([
      "identity.users.context.read",
    ]);
    response = await fetch(url, {
      headers: { authorization: `Bearer ${serviceToken}` },
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw errors.unavailable(
      "IDENTITY_UNAVAILABLE",
      "Identity Service недоступен",
    );
  }
  if (response.status === 404)
    throw errors.unprocessable(
      "ASSIGNEE_INVALID",
      "Назначаемый пользователь не найден",
    );
  if (!response.ok)
    throw errors.unavailable(
      "IDENTITY_UNAVAILABLE",
      "Identity Service недоступен",
    );
  const user = unwrap(await response.json());
  const permissions = user?.permissions ?? [];
  if (
    user?.status !== "ACTIVE" ||
    !permissions.includes("content.requests.manage")
  ) {
    throw errors.unprocessable(
      "ASSIGNEE_INVALID",
      "Пользователь неактивен или не может обрабатывать обращения",
    );
  }
  return true;
}

module.exports = { authenticateToken, assertAssignableUser, introspect };
