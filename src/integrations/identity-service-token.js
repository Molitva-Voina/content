const {
  createPrivateKey,
  createPublicKey,
  randomUUID,
  sign,
} = require("node:crypto");
const settings = require("../config/settings");

const cached = new Map();

const encode = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

function getServiceToken(audience, scopes = [], fallbackToken = "") {
  const normalizedScopes = [...new Set(scopes)].sort();
  if (settings.auth.identityServicePrivateKey) {
    const now = Math.floor(Date.now() / 1000);
    const cacheKey = `${audience}\u0000${normalizedScopes.join(" ")}`;
    const current = cached.get(cacheKey);
    if (current?.expiresAt > now + 15) return current.token;

    const header = encode({
      alg: "RS256",
      typ: "JWT",
      kid: settings.auth.identityServiceKeyId,
    });
    const payload = encode({
      iss: settings.auth.identityServiceIssuer,
      aud: audience,
      sub: settings.auth.identityServiceSubject,
      iat: now,
      exp: now + settings.auth.identityServiceTtlSeconds,
      jti: randomUUID(),
      scope: normalizedScopes.join(" "),
    });
    const signingInput = `${header}.${payload}`;
    const signature = sign(
      "RSA-SHA256",
      Buffer.from(signingInput),
      createPrivateKey(settings.auth.identityServicePrivateKey),
    ).toString("base64url");
    const token = `${signingInput}.${signature}`;
    cached.set(cacheKey, {
      token,
      expiresAt: now + settings.auth.identityServiceTtlSeconds,
    });
    return token;
  }

  // A static credential remains a development/test-only compatibility path.
  if (settings.api.nodeEnv !== "production") return fallbackToken;
  return "";
}

function getIdentityServiceToken(scopes = []) {
  return getServiceToken(
    settings.auth.identityServiceAudience,
    scopes,
    settings.auth.identityServiceToken ?? "",
  );
}

function serviceJwks() {
  if (
    !settings.auth.identityServicePrivateKey ||
    !settings.auth.identityServiceKeyId
  )
    return { keys: [] };
  const publicKey = createPublicKey(
    createPrivateKey(settings.auth.identityServicePrivateKey),
  );
  return {
    keys: [
      {
        ...publicKey.export({ format: "jwk" }),
        kid: settings.auth.identityServiceKeyId,
        use: "sig",
        alg: "RS256",
      },
    ],
  };
}

module.exports = { getIdentityServiceToken, getServiceToken, serviceJwks };
