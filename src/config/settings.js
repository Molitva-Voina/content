require("./load-env");

const {
  joinUrl,
  resolveAlias,
  resolveBaseUrl,
  resolveEndpoint,
} = require("./env-compat");

const IDENTITY_INTROSPECTION_PATH = "/internal/v1/auth/introspect";
const IDENTITY_USERS_PATH = "/internal/v1/users";
const NOTIFICATION_DELIVERIES_PATH = "/internal/v1/deliveries";

const bool = (value, fallback = false) =>
  value == null ? fallback : /^(1|true|yes)$/i.test(value);
const list = (value, fallback = []) =>
  value
    ? value
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean)
    : fallback;
const int = (value, fallback, min = 0) => {
  const parsed = Number.parseInt(value ?? fallback, 10);
  if (!Number.isFinite(parsed) || parsed < min) {
    throw new Error(`Invalid numeric configuration: ${value}`);
  }
  return parsed;
};

const jsonObject = (value, name) => {
  if (!value) return {};
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error(`Invalid JSON configuration: ${name}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error(`Invalid object configuration: ${name}`);
  return parsed;
};

const internalServiceSubjects = list(process.env.INTERNAL_SERVICE_SUBJECTS);
const configuredServiceJwksUrls = jsonObject(
  process.env.INTERNAL_SERVICE_JWKS_URLS_JSON,
  "INTERNAL_SERVICE_JWKS_URLS_JSON",
);
const internalServiceJwksUrls = Object.fromEntries(
  internalServiceSubjects
    .map((subject) => {
      const envName = `${subject.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_SERVICE_JWKS_URL`;
      const url = process.env[envName] ?? configuredServiceJwksUrls[subject];
      return url ? [subject, url] : null;
    })
    .filter(Boolean),
);
if (
  process.env.INTERNAL_SERVICE_JWKS_URL &&
  internalServiceSubjects.length === 1 &&
  !internalServiceJwksUrls[internalServiceSubjects[0]]
) {
  internalServiceJwksUrls[internalServiceSubjects[0]] =
    process.env.INTERNAL_SERVICE_JWKS_URL;
}

const identityBaseUrl = resolveBaseUrl({
  newName: "IDENTITY_BASE_URL",
  legacyEndpoints: [
    {
      oldName: "IDENTITY_INTROSPECTION_URL",
      path: IDENTITY_INTROSPECTION_PATH,
    },
    { oldName: "IDENTITY_USER_CHECK_URL", path: IDENTITY_USERS_PATH },
  ],
});

module.exports = {
  features: {
    personalPrayers: bool(process.env.FEATURE_PERSONAL_PRAYERS_ENABLED, false),
  },
  deployment: {
    docker: bool(process.env.DOCKER),
    dockerRaw: process.env.DOCKER,
  },
  api: {
    port: int(process.env.API_PORT, 3002, 1),
    serviceName: process.env.API_SERVICE_NAME ?? "content",
    nodeEnv: process.env.NODE_ENV ?? "development",
    trustProxy: bool(process.env.TRUST_PROXY),
    corsOrigins: list(process.env.CORS_ORIGINS, ["http://localhost:3000"]),
    logger: {
      level: process.env.API_LOGGER_LEVEL ?? "info",
      paths: process.env.API_LOGGER_PATH?.split("|") ?? [
        "password",
        "passwordHash",
        "token",
        "accessToken",
        "refreshToken",
        "authorization",
        "req.headers.authorization",
        "req.headers.cookie",
        "req.body.password",
        "req.body.token",
        "req.body.email",
        "req.body.message",
        "req.body.recipient",
        "req.body.variables",
        "*.recipient",
        "*.variables",
        'res.headers["set-cookie"]',
        "*.clientSecret",
        "*.cookie",
      ],
      censor: process.env.API_LOGGER_CENSOR ?? "[REDACTED]",
    },
  },
  auth: {
    issuer: process.env.JWT_ISSUER ?? "identity",
    audience: process.env.JWT_AUDIENCE ?? "molitva-api",
    secret: process.env.JWT_SECRET,
    identityBaseUrl,
    jwksUrl: resolveAlias("IDENTITY_ACCESS_JWKS_URL", "JWKS_URL"),
    introspectionUrl: joinUrl(identityBaseUrl, IDENTITY_INTROSPECTION_PATH),
    identityUserCheckUrl: joinUrl(identityBaseUrl, IDENTITY_USERS_PATH),
    identityServicePrivateKey: process.env.CONTENT_SERVICE_PRIVATE_KEY?.replace(
      /\\n/g,
      "\n",
    ),
    identityServiceKeyId: process.env.CONTENT_SERVICE_KEY_ID,
    identityServiceIssuer: process.env.SERVICE_JWT_ISSUER ?? "molitva-services",
    identityServiceAudience:
      process.env.IDENTITY_SERVICE_AUDIENCE ?? "identity-internal",
    identityServiceSubject: process.env.CONTENT_SERVICE_SUBJECT ?? "content",
    identityServiceTtlSeconds: int(
      process.env.SERVICE_JWT_TTL_SECONDS,
      120,
      30,
    ),
    identityServiceToken: process.env.IDENTITY_SERVICE_TOKEN,
    cacheTtlSeconds: int(process.env.AUTH_CACHE_TTL_SECONDS, 60, 1),
    internalServiceToken: process.env.INTERNAL_SERVICE_TOKEN,
    internalServiceJwksUrl: process.env.INTERNAL_SERVICE_JWKS_URL,
    internalServiceJwksUrls,
    internalServiceIssuer:
      process.env.INTERNAL_SERVICE_ISSUER ?? "molitva-services",
    internalServiceAudience:
      process.env.INTERNAL_SERVICE_AUDIENCE ?? "content-internal",
    internalServiceSubjects,
    internalServiceMaxTtlSeconds: int(
      process.env.SERVICE_JWT_MAX_TTL_SECONDS,
      300,
      30,
    ),
  },
  metrics: {
    bearerToken: process.env.METRICS_BEARER_TOKEN,
  },
  rateLimit: {
    publicReadBackend: process.env.PUBLIC_READ_RATE_LIMIT_BACKEND ?? "memory",
    publicReadWindowMs: int(
      process.env.PUBLIC_READ_RATE_LIMIT_WINDOW_MS,
      60000,
      1,
    ),
    publicReadMax: int(process.env.PUBLIC_READ_RATE_LIMIT_MAX, 90, 1),
    publicReadIpMax: int(process.env.PUBLIC_READ_RATE_LIMIT_IP_MAX, 600, 1),
    publicSearchMax: int(process.env.PUBLIC_SEARCH_RATE_LIMIT_MAX, 20, 1),
    authenticatedReadMax: int(
      process.env.AUTHENTICATED_READ_RATE_LIMIT_MAX,
      300,
      1,
    ),
  },
  storage: {
    endpoint:
      process.env.CONTENT_S3_INTERNAL_ENDPOINT ??
      process.env.S3_ENDPOINT ??
      "http://localhost:9000",
    publicEndpoint:
      process.env.CONTENT_S3_PUBLIC_ENDPOINT ??
      process.env.S3_PUBLIC_ENDPOINT ??
      process.env.CONTENT_S3_INTERNAL_ENDPOINT ??
      process.env.S3_ENDPOINT ??
      "http://localhost:9000",
    region:
      process.env.CONTENT_S3_REGION ?? process.env.S3_REGION ?? "us-east-1",
    bucket: process.env.CONTENT_S3_BUCKET ?? process.env.S3_BUCKET ?? "content",
    accessKey: process.env.CONTENT_S3_ACCESS_KEY ?? process.env.S3_ACCESS_KEY,
    secretKey: process.env.CONTENT_S3_SECRET_KEY ?? process.env.S3_SECRET_KEY,
    forcePathStyle: bool(process.env.S3_FORCE_PATH_STYLE, true),
    bucketPublic: bool(process.env.CONTENT_S3_BUCKET_PUBLIC, false),
    tlsRejectUnauthorized: bool(
      process.env.CONTENT_S3_TLS_REJECT_UNAUTHORIZED,
      true,
    ),
    signedUrlTtlSeconds: int(process.env.S3_SIGNED_URL_TTL_SECONDS, 300, 1),
    documentUrlTtlSeconds: int(
      process.env.BOOK_DOCUMENT_URL_TTL_SECONDS,
      3600,
      60,
    ),
    uploadUrlTtlSeconds: int(process.env.S3_UPLOAD_URL_TTL_SECONDS, 900, 1),
    cleanupIntervalMs: int(
      process.env.STORAGE_CLEANUP_INTERVAL_MS,
      60000,
      1000,
    ),
    uploadCleanupGraceSeconds: int(
      process.env.UPLOAD_CLEANUP_GRACE_SECONDS,
      86400,
      60,
    ),
    orphanAuditIntervalMs: int(
      process.env.STORAGE_ORPHAN_AUDIT_INTERVAL_MS,
      6 * 60 * 60 * 1000,
      60000,
    ),
    orphanGraceSeconds: int(
      process.env.STORAGE_ORPHAN_GRACE_SECONDS,
      86400,
      60,
    ),
    coverMaxBytes: int(process.env.BOOK_COVER_MAX_BYTES, 5 * 1024 * 1024, 1),
    documentMaxBytes: int(
      process.env.BOOK_DOCUMENT_MAX_BYTES,
      100 * 1024 * 1024,
      1,
    ),
  },
  integrations: {
    captchaVerifyUrl: process.env.CAPTCHA_VERIFY_URL,
    captchaSecret: process.env.CAPTCHA_SECRET,
    captchaBypass: bool(process.env.CAPTCHA_BYPASS, false),
    notificationBaseUrl: process.env.NOTIFICATION_BASE_URL,
    notificationsUrl: resolveEndpoint({
      newBaseName: "NOTIFICATION_BASE_URL",
      path: NOTIFICATION_DELIVERIES_PATH,
      oldName: "NOTIFICATION_URL",
    }),
    notificationAudience:
      process.env.NOTIFICATIONS_SERVICE_AUDIENCE ?? "notifications-internal",
    notificationServiceToken: process.env.NOTIFICATION_SERVICE_TOKEN,
    emailTestAllowedDomains: list(process.env.EMAIL_TEST_ALLOWED_DOMAINS),
    malwareScanMode: process.env.MALWARE_SCAN_MODE ?? "clamav",
    clamavHost: process.env.CLAMAV_HOST ?? "127.0.0.1",
    clamavPort: int(process.env.CLAMAV_PORT, 3310, 1),
    clamavTimeoutMs: int(process.env.CLAMAV_TIMEOUT_MS, 30000, 1000),
  },
  rabbitmq: {
    url: process.env.RABBITMQ_URL,
    passwordFile: process.env.RABBITMQ_PASSWORD_FILE,
    tlsCaFile: process.env.RABBITMQ_TLS_CA_FILE,
    tlsCertFile: process.env.RABBITMQ_TLS_CERT_FILE,
    tlsKeyFile: process.env.RABBITMQ_TLS_KEY_FILE,
    tlsServername: process.env.RABBITMQ_TLS_SERVERNAME,
    exchange: process.env.RABBITMQ_EXCHANGE ?? "molitva.events",
    connectTimeoutMs: int(process.env.RABBITMQ_CONNECT_TIMEOUT_MS, 5000, 1000),
    maxMessageBytes: int(process.env.RABBITMQ_MAX_MESSAGE_BYTES, 131072, 1024),
  },
  jobs: {
    enabled: bool(process.env.JOBS_ENABLED, process.env.NODE_ENV !== "test"),
    outboxBatchSize: int(process.env.OUTBOX_BATCH_SIZE, 100, 1),
    outboxLeaseSeconds: int(process.env.OUTBOX_LEASE_SECONDS, 60, 5),
  },
};
