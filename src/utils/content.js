const crypto = require("node:crypto");
const { errors } = require("../errors/app-error");

function normalizeDomain(raw) {
  if (typeof raw !== "string" || !raw.trim())
    throw errors.badRequest("DOMAIN_INVALID", "Домен обязателен");
  let input = raw.trim().toLowerCase();
  if (!/^https?:\/\//.test(input)) input = `http://${input}`;
  let url;
  try {
    url = new URL(input);
  } catch {
    throw errors.badRequest("DOMAIN_INVALID", "Некорректный домен");
  }
  if (url.pathname !== "/" || url.search || url.hash || !url.hostname)
    throw errors.badRequest("DOMAIN_INVALID", "Домен не должен содержать путь");
  return url.hostname.replace(/\.$/, "");
}

function stripUnsafeHtml(value) {
  if (value == null) return value;
  return String(value)
    .replace(
      /<\s*(script|style|iframe|object|embed|form)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi,
      "",
    )
    .replace(/<\s*(script|style|iframe|object|embed|form)[^>]*\/?>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*(["'])\s*javascript:[\s\S]*?\2/gi, '$1="#"');
}

const escapeXml = (value) =>
  String(value).replace(
    /[<>&'"]/g,
    (char) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        "'": "&apos;",
        '"': "&quot;",
      })[char],
  );
const plainText = (value) =>
  value == null
    ? value
    : String(value)
        .replace(/<[^>]*>/g, "")
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const hash = (value) =>
  crypto
    .createHash("sha256")
    .update(typeof value === "string" ? value : JSON.stringify(value))
    .digest("hex");

module.exports = {
  normalizeDomain,
  stripUnsafeHtml,
  escapeXml,
  plainText,
  hash,
};
