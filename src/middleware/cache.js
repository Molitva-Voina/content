const crypto = require("node:crypto");
const startedAt = new Date(Math.floor(Date.now() / 1000) * 1000).toUTCString();

const stableBody = (body, contentType = "") => {
  const value = Buffer.isBuffer(body)
    ? body.toString("utf8")
    : String(body ?? "");
  if (!contentType.includes("json")) return value;
  try {
    const parsed = JSON.parse(value);
    if (parsed?.meta && typeof parsed.meta === "object")
      delete parsed.meta.requestId;
    return JSON.stringify(parsed);
  } catch {
    return value;
  }
};

const matches = (header, etag) =>
  String(header ?? "")
    .split(",")
    .map((value) => value.trim())
    .some((value) => value === "*" || value === etag || value === `W/${etag}`);

const publicCache = () => (req, res, next) => {
  const original = res.send.bind(res);
  res.send = (body) => {
    if (res.statusCode < 200 || res.statusCode >= 300) return original(body);
    const contentType = res.get("content-type") ?? "";
    const representation = stableBody(body, contentType);
    const etag =
      res.get("etag") ??
      `"${crypto.createHash("sha256").update(representation).digest("base64url")}"`;
    res.set({
      ETag: etag,
      "Cache-Control": "public, max-age=0, must-revalidate",
    });
    res.vary("Origin");
    res.vary("Accept-Encoding");
    if (/^(?:text\/plain|application\/xml|text\/xml)/i.test(contentType))
      res.set("Last-Modified", startedAt);
    if (matches(req.get("if-none-match"), etag)) return res.status(304).end();
    return original(body);
  };
  next();
};

const noStore = (_req, res, next) => {
  res.set({ "Cache-Control": "private, no-store", Pragma: "no-cache" });
  next();
};

module.exports = { publicCache, noStore, stableBody };
