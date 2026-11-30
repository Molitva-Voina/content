const { createPrivateKey } = require("node:crypto");
const settings = require("./settings");
const isPlaceholder = (value) =>
  /^(change[-_]?me|postgres)([-_].*)?$/i.test(String(value ?? ""));
const isDockerDnsName = (value) =>
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(value);

function validateDeploymentUrl(
  missing,
  name,
  value,
  { publicUrl = false } = {},
) {
  if (!value) return;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    missing.push(`${name} must be an absolute URL`);
    return;
  }
  if (publicUrl || !settings.deployment.docker) {
    if (parsed.protocol !== "https:") missing.push(`${name} must use HTTPS`);
    if (["localhost", "127.0.0.1", "::1"].includes(parsed.hostname))
      missing.push(`${name} must not use localhost in production`);
    return;
  }
  if (parsed.protocol !== "http:")
    missing.push(`${name} must use HTTP when DOCKER=true`);
  if (!isDockerDnsName(parsed.hostname))
    missing.push(`${name} must use a Docker DNS service name when DOCKER=true`);
}

function validateConfiguration() {
  if (!settings.api.serviceName.trim()) {
    throw new Error("Missing or invalid configuration: API_SERVICE_NAME");
  }
  if (settings.api.nodeEnv === "production") {
    const missing = [];
    if (!/^(true|false)$/i.test(String(settings.deployment.dockerRaw ?? "")))
      missing.push("DOCKER must be explicitly true or false");
    if (!process.env.DATABASE_URL) missing.push("DATABASE_URL");
    if (!settings.auth.identityBaseUrl) missing.push("IDENTITY_BASE_URL");
    if (!settings.auth.jwksUrl) missing.push("IDENTITY_ACCESS_JWKS_URL");
    if (!settings.auth.identityServicePrivateKey)
      missing.push("CONTENT_SERVICE_PRIVATE_KEY");
    if (!settings.auth.identityServiceKeyId)
      missing.push("CONTENT_SERVICE_KEY_ID");
    if (settings.auth.identityServiceTtlSeconds > 300)
      missing.push("SERVICE_JWT_TTL_SECONDS<=300");
    if (!settings.storage.accessKey) missing.push("CONTENT_S3_ACCESS_KEY");
    if (!settings.storage.secretKey) missing.push("CONTENT_S3_SECRET_KEY");
    if (!process.env.CONTENT_S3_INTERNAL_ENDPOINT)
      missing.push("CONTENT_S3_INTERNAL_ENDPOINT");
    if (!process.env.CONTENT_S3_PUBLIC_ENDPOINT)
      missing.push("CONTENT_S3_PUBLIC_ENDPOINT");
    const databasePassword = (() => {
      try {
        return decodeURIComponent(new URL(process.env.DATABASE_URL).password);
      } catch {
        return "";
      }
    })();
    if (["postgres", "change-me", "change_me"].includes(databasePassword))
      missing.push("DATABASE_URL must not contain a default password");
    for (const [name, value] of [
      ["CONTENT_S3_SECRET_KEY", settings.storage.secretKey],
      ["CAPTCHA_SECRET", settings.integrations.captchaSecret],
      ["METRICS_BEARER_TOKEN", settings.metrics.bearerToken],
    ]) {
      if (isPlaceholder(value))
        missing.push(`${name} must not use a default value`);
    }
    if (
      /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i.test(
        settings.storage.publicEndpoint,
      )
    )
      missing.push("CONTENT_S3_PUBLIC_ENDPOINT must be externally reachable");
    if (!/^https:\/\//i.test(settings.storage.publicEndpoint))
      missing.push("CONTENT_S3_PUBLIC_ENDPOINT must use HTTPS");
    if (
      /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i.test(
        settings.storage.endpoint,
      )
    )
      missing.push("CONTENT_S3_INTERNAL_ENDPOINT must not use localhost");
    if (settings.storage.bucketPublic)
      missing.push("CONTENT_S3_BUCKET_PUBLIC=false");
    if (!settings.storage.tlsRejectUnauthorized)
      missing.push("CONTENT_S3_TLS_REJECT_UNAUTHORIZED=true");
    if (!settings.auth.internalServiceSubjects.length)
      missing.push("INTERNAL_SERVICE_SUBJECTS");
    if (!settings.auth.internalServiceSubjects.includes("notifications"))
      missing.push("INTERNAL_SERVICE_SUBJECTS must include notifications");
    for (const subject of settings.auth.internalServiceSubjects) {
      if (!settings.auth.internalServiceJwksUrls[subject])
        missing.push(`JWKS URL for internal service ${subject}`);
    }
    if (!settings.metrics.bearerToken) missing.push("METRICS_BEARER_TOKEN");
    if (
      Boolean(settings.integrations.captchaVerifyUrl) !==
      Boolean(settings.integrations.captchaSecret)
    ) {
      missing.push(
        "CAPTCHA_VERIFY_URL and CAPTCHA_SECRET must be set together",
      );
    }
    if (!settings.integrations.notificationBaseUrl)
      missing.push("NOTIFICATION_BASE_URL");
    if (settings.rateLimit.publicReadBackend !== "database")
      missing.push("PUBLIC_READ_RATE_LIMIT_BACKEND=database");
    if (settings.integrations.malwareScanMode === "disabled")
      missing.push("MALWARE_SCAN_MODE=clamav");
    if (!settings.rabbitmq.url) missing.push("RABBITMQ_URL");
    if (settings.rabbitmq.url && !/^amqps:\/\//i.test(settings.rabbitmq.url))
      missing.push("RABBITMQ_URL must use amqps in production");
    if (settings.rabbitmq.url) {
      try {
        const rabbitUrl = new URL(settings.rabbitmq.url);
        if (!rabbitUrl.username)
          missing.push("RABBITMQ_URL must include a service username");
        if (rabbitUrl.password)
          missing.push(
            "RABBITMQ_URL must not contain a password in production",
          );
      } catch {
        missing.push("RABBITMQ_URL must be a valid AMQP URL");
      }
    }
    for (const [name, value] of [
      ["RABBITMQ_PASSWORD_FILE", settings.rabbitmq.passwordFile],
      ["RABBITMQ_TLS_CA_FILE", settings.rabbitmq.tlsCaFile],
      ["RABBITMQ_TLS_CERT_FILE", settings.rabbitmq.tlsCertFile],
      ["RABBITMQ_TLS_KEY_FILE", settings.rabbitmq.tlsKeyFile],
    ]) {
      if (!value) missing.push(name);
    }
    validateDeploymentUrl(
      missing,
      "IDENTITY_BASE_URL",
      settings.auth.identityBaseUrl,
    );
    validateDeploymentUrl(
      missing,
      "IDENTITY_ACCESS_JWKS_URL",
      settings.auth.jwksUrl,
    );
    validateDeploymentUrl(
      missing,
      "CONTENT_S3_INTERNAL_ENDPOINT",
      settings.storage.endpoint,
    );
    validateDeploymentUrl(
      missing,
      "CONTENT_S3_PUBLIC_ENDPOINT",
      settings.storage.publicEndpoint,
      {
        publicUrl: true,
      },
    );
    validateDeploymentUrl(
      missing,
      "NOTIFICATION_BASE_URL",
      settings.integrations.notificationBaseUrl,
    );
    validateDeploymentUrl(
      missing,
      "CAPTCHA_VERIFY_URL",
      settings.integrations.captchaVerifyUrl,
      {
        publicUrl: true,
      },
    );
    for (const [subject, url] of Object.entries(
      settings.auth.internalServiceJwksUrls,
    )) {
      validateDeploymentUrl(
        missing,
        `JWKS URL for internal service ${subject}`,
        url,
      );
    }
    if (missing.length)
      throw new Error(
        `Missing production configuration: ${missing.join(", ")}`,
      );
    try {
      const key = createPrivateKey(settings.auth.identityServicePrivateKey);
      if (key.asymmetricKeyType !== "rsa") throw new Error("not RSA");
    } catch {
      throw new Error(
        "CONTENT_SERVICE_PRIVATE_KEY must be a valid RSA private key",
      );
    }
  }
}

module.exports = { validateConfiguration };
