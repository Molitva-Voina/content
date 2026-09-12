const { AppError } = require("../errors/app-error");

const notFoundHandler = (_req, _res, next) => {
  next(new AppError(404, "RESOURCE_NOT_FOUND", "Маршрут не найден"));
};

const errorHandler = (err, req, res, _next) => {
  if (res.headersSent) return;

  let safe = err;
  if (err?.type === "entity.too.large") {
    safe = new AppError(413, "PAYLOAD_TOO_LARGE", "Превышен размер JSON body");
  } else if (
    err instanceof SyntaxError &&
    err.status === 400 &&
    "body" in err
  ) {
    safe = new AppError(400, "JSON_INVALID", "Некорректный JSON");
  } else if (
    !(err instanceof AppError) &&
    Number.isInteger(err.statusCode) &&
    err.statusCode >= 400 &&
    err.statusCode < 500
  ) {
    safe = new AppError(
      err.statusCode,
      err.code ?? "REQUEST_REJECTED",
      err.message ?? "Запрос отклонён",
    );
  } else if (
    !(err instanceof AppError) &&
    typeof err?.code === "string" &&
    err.code.startsWith("P")
  ) {
    if (err.code === "P2002")
      safe = new AppError(
        409,
        "RESOURCE_CONFLICT",
        "Объект с такими уникальными полями уже существует",
      );
    else if (err.code === "P2003")
      safe = new AppError(
        409,
        "STATE_CONFLICT",
        "Связанный объект не существует или используется",
      );
    else if (err.code === "P2025")
      safe = new AppError(404, "RESOURCE_NOT_FOUND", "Объект не найден");
    else if (err.code === "P2023")
      safe = new AppError(400, "VALIDATION_FAILED", "Некорректный параметр");
    else if (err.code === "P2034")
      safe = new AppError(
        409,
        "STATE_CONFLICT",
        "Конфликт параллельного изменения",
      );
    else
      safe = new AppError(
        503,
        "DATABASE_UNAVAILABLE",
        "База данных временно недоступна",
      );
  } else if (!(err instanceof AppError)) {
    safe = new AppError(500, "INTERNAL_ERROR", "Внутренняя ошибка");
  }

  const log =
    safe.statusCode >= 500
      ? req.log?.error.bind(req.log)
      : req.log?.warn.bind(req.log);
  log?.({ err, code: safe.code, requestId: req.id }, "Request failed");

  res.status(safe.statusCode).json({
    error: {
      code: safe.code,
      message: safe.message,
      details: safe.details ?? [],
      requestId: req.id,
    },
  });
};

module.exports = { notFoundHandler, errorHandler };
