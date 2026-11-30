const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const { privateKey } = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

Object.assign(process.env, {
  NODE_ENV: "production",
  DOCKER: "false",
  DATABASE_URL: "postgresql://content.invalid/molitva",
  IDENTITY_BASE_URL: "https://identity.invalid",
  IDENTITY_ACCESS_JWKS_URL: "https://identity.invalid/.well-known/jwks.json",
  CONTENT_SERVICE_PRIVATE_KEY: privateKey
    .export({ format: "pem", type: "pkcs8" })
    .toString(),
  CONTENT_SERVICE_KEY_ID: "content-key-1",
  SERVICE_JWT_TTL_SECONDS: "120",
  METRICS_BEARER_TOKEN: "monitoring-token",
  PRAYER_SERVICE_JWKS_URL:
    "https://prayer.invalid/.well-known/service-jwks.json",
  NOTIFICATIONS_SERVICE_JWKS_URL:
    "https://notifications.invalid/.well-known/service-jwks.json",
  INTERNAL_SERVICE_SUBJECTS: "prayer,notifications",
  SERVICE_JWT_MAX_TTL_SECONDS: "300",
  PUBLIC_READ_RATE_LIMIT_BACKEND: "database",
  CONTENT_S3_INTERNAL_ENDPOINT: "https://content-minio.internal",
  CONTENT_S3_PUBLIC_ENDPOINT: "https://content-storage.invalid",
  CONTENT_S3_ACCESS_KEY: "access",
  CONTENT_S3_SECRET_KEY: "secret",
  CAPTCHA_VERIFY_URL: "https://captcha.invalid/verify",
  CAPTCHA_SECRET: "secret",
  NOTIFICATION_BASE_URL: "https://notification.invalid",
  NOTIFICATION_SERVICE_TOKEN: "service-token",
  RABBITMQ_URL: "amqps://content@rabbitmq.invalid/molitva",
  RABBITMQ_PASSWORD_FILE: "/run/secrets/rabbitmq_password",
  RABBITMQ_TLS_CA_FILE: "/run/secrets/rabbitmq_tls_ca",
  RABBITMQ_TLS_CERT_FILE: "/run/secrets/rabbitmq_tls_cert",
  RABBITMQ_TLS_KEY_FILE: "/run/secrets/rabbitmq_tls_key",
  MALWARE_SCAN_MODE: "clamav",
});

const { validateConfiguration } = require("../src/config/validate");
const settings = require("../src/config/settings");

test("production configuration requires distributed limiting and current identity/service-auth contracts", () => {
  assert.doesNotThrow(validateConfiguration);
});

test("production may defer captcha, but rejects a partial captcha configuration", () => {
  const originalUrl = settings.integrations.captchaVerifyUrl;
  const originalSecret = settings.integrations.captchaSecret;
  try {
    settings.integrations.captchaVerifyUrl = undefined;
    settings.integrations.captchaSecret = undefined;
    assert.doesNotThrow(validateConfiguration);

    settings.integrations.captchaVerifyUrl = "https://captcha.invalid/verify";
    assert.throws(
      validateConfiguration,
      /CAPTCHA_VERIFY_URL and CAPTCHA_SECRET must be set together/,
    );
  } finally {
    settings.integrations.captchaVerifyUrl = originalUrl;
    settings.integrations.captchaSecret = originalSecret;
  }
});
