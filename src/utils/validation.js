const { errors } = require("../errors/app-error");

const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

function object(value, name = "body") {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw errors.badRequest(
      "VALIDATION_FAILED",
      `${name} должен быть объектом`,
    );
  }
  return value;
}

function only(input, allowed, name = "body") {
  object(input, name);
  const unknown = Object.keys(input).filter((key) => !allowed.includes(key));
  if (unknown.length) {
    throw errors.badRequest(
      "UNKNOWN_FIELD",
      `Неизвестные поля в ${name}`,
      unknown.map((field) => ({ field })),
    );
  }
  return input;
}

function string(value, field, options = {}) {
  const {
    required = false,
    min = required ? 1 : 0,
    max = 1000,
    pattern,
    trim = true,
    nullable = false,
  } = options;
  if (value === null && nullable) return null;
  if (value === undefined) {
    if (required)
      throw errors.badRequest("VALIDATION_FAILED", `Поле ${field} обязательно`);
    return undefined;
  }
  if (typeof value !== "string")
    throw errors.badRequest(
      "VALIDATION_FAILED",
      `Поле ${field} должно быть строкой`,
    );
  const result = trim ? value.trim() : value;
  if (
    result.length < min ||
    result.length > max ||
    (pattern && !pattern.test(result))
  ) {
    throw errors.unprocessable(
      "VALIDATION_FAILED",
      `Некорректное поле ${field}`,
      [{ field }],
    );
  }
  return result;
}

function boolean(value, field) {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean")
    throw errors.badRequest(
      "VALIDATION_FAILED",
      `Поле ${field} должно быть boolean`,
    );
  return value;
}

function integer(
  value,
  field,
  { min = 0, max = Number.MAX_SAFE_INTEGER, required = false } = {},
) {
  if (value === undefined) {
    if (required)
      throw errors.badRequest("VALIDATION_FAILED", `Поле ${field} обязательно`);
    return undefined;
  }
  if (!Number.isInteger(value) || value < min || value > max) {
    throw errors.badRequest(
      "VALIDATION_FAILED",
      `Поле ${field} должно быть целым числом от ${min} до ${max}`,
    );
  }
  return value;
}

function id(value, field = "id", required = true) {
  if (value === undefined || value === null || value === "") {
    if (required)
      throw errors.badRequest("ID_INVALID", `Поле ${field} обязательно`);
    return undefined;
  }
  if (!/^[1-9]\d*$/.test(String(value)))
    throw errors.badRequest("ID_INVALID", `Некорректный ${field}`);
  return BigInt(value);
}

function date(value, field, required = false) {
  if (value === undefined) {
    if (required)
      throw errors.badRequest("VALIDATION_FAILED", `Поле ${field} обязательно`);
    return undefined;
  }
  const result = new Date(value);
  if (Number.isNaN(result.getTime()))
    throw errors.badRequest("VALIDATION_FAILED", `Некорректная дата ${field}`);
  return result;
}

function enumValue(value, field, values, required = false) {
  if (value === undefined) {
    if (required)
      throw errors.badRequest("VALIDATION_FAILED", `Поле ${field} обязательно`);
    return undefined;
  }
  const result = String(value).toUpperCase();
  if (!values.includes(result))
    throw errors.badRequest(
      "VALIDATION_FAILED",
      `Некорректное значение ${field}`,
    );
  return result;
}

module.exports = {
  own,
  object,
  only,
  string,
  boolean,
  integer,
  id,
  date,
  enumValue,
};
