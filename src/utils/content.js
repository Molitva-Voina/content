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

const richTextTags = new Set([
  "a",
  "blockquote",
  "br",
  "div",
  "em",
  "h2",
  "h3",
  "i",
  "li",
  "ol",
  "p",
  "span",
  "strong",
  "u",
  "ul",
]);
const richTextFonts = new Map([
  ["eb garamond", "'EB Garamond', Georgia, serif"],
  ["georgia", "Georgia, serif"],
  ["inter", "Inter, Arial, sans-serif"],
  ["arial", "Arial, sans-serif"],
  ["times new roman", "'Times New Roman', serif"],
]);
const richTextSizes = new Set([
  "14px",
  "16px",
  "18px",
  "20px",
  "24px",
  "28px",
  "32px",
  "36px",
]);

const escapeHtmlAttribute = (value) =>
  String(value).replace(
    /[&"<>]/g,
    (character) =>
      ({
        "&": "&amp;",
        '"': "&quot;",
        "<": "&lt;",
        ">": "&gt;",
      })[character],
  );

const decodeCodePoint = (raw, radix) => {
  const codePoint = Number.parseInt(raw, radix);
  return Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
    ? String.fromCodePoint(codePoint)
    : "";
};

const decodeHtmlAttribute = (value) =>
  String(value)
    .replace(/&#(\d+);?/g, (_, code) => decodeCodePoint(code, 10))
    .replace(/&#x([0-9a-f]+);?/gi, (_, code) => decodeCodePoint(code, 16))
    .replace(
      /&(colon|tab|newline|amp|quot|apos);/gi,
      (_, name) =>
        ({
          colon: ":",
          tab: "\t",
          newline: "\n",
          amp: "&",
          quot: '"',
          apos: "'",
        })[name.toLowerCase()],
    );

function safeRichTextHref(raw) {
  const href = decodeHtmlAttribute(raw)
    .trim()
    .replace(/[\u0000-\u001f\u007f\s]+/g, "");
  if (!href) return null;
  if (href.startsWith("#") || href.startsWith("/")) return href;
  try {
    const url = new URL(href);
    return ["http:", "https:", "mailto:"].includes(url.protocol) ? href : null;
  } catch {
    return null;
  }
}

function safeRichTextStyle(raw) {
  const styles = [];
  for (const declaration of String(raw || "").split(";")) {
    const separator = declaration.indexOf(":");
    if (separator === -1) continue;
    const property = declaration.slice(0, separator).trim().toLowerCase();
    const value = declaration
      .slice(separator + 1)
      .trim()
      .replace(/\s*!important\s*$/i, "");
    if (property === "font-family") {
      const firstFamily = value
        .split(",")[0]
        .replace(/["']/g, "")
        .trim()
        .toLowerCase();
      const font = richTextFonts.get(firstFamily);
      if (font) styles.push(`font-family: ${font}`);
    } else if (
      property === "font-size" &&
      richTextSizes.has(value.toLowerCase())
    ) {
      styles.push(`font-size: ${value.toLowerCase()}`);
    } else if (
      property === "text-align" &&
      ["left", "center", "right"].includes(value.toLowerCase())
    ) {
      styles.push(`text-align: ${value.toLowerCase()}`);
    } else if (
      property === "font-weight" &&
      ["600", "700", "bold"].includes(value.toLowerCase())
    ) {
      styles.push("font-weight: 700");
    } else if (property === "font-style" && value.toLowerCase() === "italic") {
      styles.push("font-style: italic");
    } else if (
      property === "text-decoration" &&
      value.toLowerCase().includes("underline")
    ) {
      styles.push("text-decoration: underline");
    }
  }
  return [...new Set(styles)].join("; ");
}

function sanitizeRichTextHtml(value) {
  if (value == null) return value;
  const withoutActiveContent = String(value)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(
      /<\s*(script|style|iframe|object|embed|form|svg|math|template)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi,
      "",
    )
    .replace(
      /<\s*(script|style|iframe|object|embed|form|svg|math|template)[^>]*\/?>/gi,
      "",
    );
  return withoutActiveContent.replace(
    /<\s*(\/?)\s*([a-z0-9-]+)([^>]*)>/gi,
    (whole, closing, rawTag, rawAttributes) => {
      const tag = rawTag.toLowerCase();
      if (!richTextTags.has(tag)) return "";
      if (closing) return tag === "br" ? "" : `</${tag}>`;
      if (tag === "br") return "<br>";

      const attributes = [];
      const styleMatch = rawAttributes.match(
        /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i,
      );
      const style = safeRichTextStyle(styleMatch?.[1] ?? styleMatch?.[2] ?? "");
      if (style) attributes.push(`style="${escapeHtmlAttribute(style)}"`);
      if (tag === "a") {
        const hrefMatch = rawAttributes.match(
          /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i,
        );
        const href = safeRichTextHref(
          hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? "",
        );
        if (href) {
          attributes.push(`href="${escapeHtmlAttribute(href)}"`);
          if (/^https?:/i.test(href))
            attributes.push('target="_blank"', 'rel="noopener noreferrer"');
        }
      }
      return `<${tag}${attributes.length ? ` ${attributes.join(" ")}` : ""}>`;
    },
  );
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
  sanitizeRichTextHtml,
  escapeXml,
  plainText,
  hash,
};
