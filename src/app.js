const express = require("express");
const path = require("node:path");
const cors = require("cors");
const settings = require("./config/settings");
const { requestLogger } = require("./config/logger");
const requestId = require("./middleware/request-id");
const { notFoundHandler, errorHandler } = require("./middleware/error-handler");
const { success } = require("./utils/json");
const { errors } = require("./errors/app-error");
const security = require("./middleware/security");
const { metrics, render: renderMetrics } = require("./middleware/metrics");
const metricsAuth = require("./middleware/metrics-auth");
const { optionalAuthenticate } = require("./middleware/authenticate");
const { publicCache, noStore } = require("./middleware/cache");
const rateLimit = require("./middleware/rate-limit");
const asyncHandler = require("./utils/async-handler");
const cms = require("./services/cms-service");
const {
  areDependenciesReady,
  checkDependencies,
} = require("./services/dependency-readiness");
const publicRoutes = require("./api/routes/public");
const adminRoutes = require("./api/routes/admin");
const internalRoutes = require("./api/routes/internal");
const { serviceJwks } = require("./integrations/identity-service-token");

const app = express();

if (settings.api.trustProxy) app.set("trust proxy", 1);

app.disable("x-powered-by");
app.use(requestId, requestLogger, metrics, security);
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || settings.api.corsOrigins.includes(origin))
        return callback(null, true);

      const error = new Error("Origin not allowed");
      error.statusCode = 403;
      error.code = "CORS_ORIGIN_DENIED";
      return callback(error);
    },
    credentials: true,
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-Guest-Session-ID",
      "X-Request-ID",
      "Idempotency-Key",
      "X-Client-Fingerprint",
      "X-Service-Token",
    ],
    exposedHeaders: [
      "X-Request-ID",
      "ETag",
      "Last-Modified",
      "RateLimit-Limit",
      "RateLimit-Remaining",
      "Retry-After",
    ],
  }),
);
const defaultJsonParser = express.json({ limit: "1mb" });
app.use((req, res, next) =>
  req.path === "/api/v1/admin/prayers/import"
    ? next()
    : defaultJsonParser(req, res, next),
);
app.use((req, _res, next) => {
  if (
    ["POST", "PUT", "PATCH", "DELETE"].includes(req.method) &&
    Number(req.get("content-length") ?? 0) > 0 &&
    req.path !== "/api/v1/admin/prayers/import" &&
    !req.is("application/json")
  ) {
    const error = new Error("Content-Type must be application/json");
    error.statusCode = 415;
    error.code = "MEDIA_TYPE_UNSUPPORTED";
    return next(error);
  }
  return next();
});

const publicRead = [optionalAuthenticate, rateLimit.publicRead()];
app.get("/health", (req, res) =>
  res.json(success(req, { status: "ok" })),
);
app.get("/.well-known/service-jwks.json", (_req, res) =>
  res.json(serviceJwks()),
);
app.get("/openapi.yaml", ...publicRead, (_req, res) =>
  res.sendFile(path.resolve(process.cwd(), "openapi.yaml")),
);
app.get(
  "/ready",
  asyncHandler(async (req, res) => {
    const dependencies = await checkDependencies();
    if (!areDependenciesReady(dependencies)) {
      throw errors.unavailable(
        "READINESS_FAILED",
        "PostgreSQL или актуальная схема недоступны",
      );
    }
    res.json(
      success(req, {
        status: "ready",
        dependencies: {
          postgres: dependencies.postgres.ready ? "ok" : "fail",
          schema: dependencies.schema.ready ? "ok" : "fail",
          objectStorage: dependencies.minio.ready ? "ok" : "degraded",
          malwareScanner: dependencies.clamav.ready ? "ok" : "degraded",
          notificationWorker: dependencies.notificationWorker.ready
            ? "ok"
            : "degraded",
          rabbitPublisher: dependencies.rabbitPublisher.ready
            ? "ok"
            : "degraded",
        },
      }),
    );
  }),
);

app.get(
  "/sitemap.xml",
  ...publicRead,
  publicCache(),
  asyncHandler(async (req, res) => {
    const sitemap = await cms.buildSitemap(req.hostname);
    res.type("application/xml").send(sitemap);
  }),
);
app.get(
  "/robots.txt",
  ...publicRead,
  publicCache(),
  asyncHandler(async (req, res) => {
    const robots = await cms.buildRobots(req.hostname);
    res.type("text/plain").send(robots);
  }),
);
app.get("/internal/metrics", noStore, metricsAuth, (_req, res) =>
  res.type("text/plain").send(renderMetrics()),
);

app.use("/api/v1/admin", adminRoutes);
app.use("/api/v1/internal", internalRoutes);
app.use("/internal/v1", internalRoutes);
app.use("/api/v1", publicRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
