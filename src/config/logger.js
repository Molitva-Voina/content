const pino = require("pino");
const pinoHttp = require("pino-http");
const settings = require("./settings");

const logger = pino({
  level: settings.api.logger.level,
  base: {
    service: settings.api.serviceName,
    environment: settings.api.nodeEnv,
  },
  redact: {
    paths: settings.api.logger.paths,
    censor: settings.api.logger.censor,
  },
});

const requestLogger = pinoHttp({
  logger,
  autoLogging: {
    ignore: (req) => ["/health", "/ready"].includes(req.url?.split("?")[0]),
  },
  genReqId: (req) => req.id,
  serializers: {
    req: (req) => ({
      id: req.id,
      method: req.method,
      path: req.url?.split("?")[0],
      remoteAddress: req.remoteAddress,
    }),
    res: (res) => ({ statusCode: res.statusCode }),
  },
});

module.exports = { logger, requestLogger };
