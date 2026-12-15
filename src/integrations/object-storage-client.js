const crypto = require("node:crypto");
const settings = require("../config/settings");
const { errors } = require("../errors/app-error");
const telemetry = require("../services/telemetry-service");

const encode = (value) =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
const sha256 = (value) =>
  crypto.createHash("sha256").update(value).digest("hex");
const hmac = (key, value, encoding) =>
  crypto.createHmac("sha256", key).update(value).digest(encoding);
const dates = (date = new Date()) => {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amzDate: iso, day: iso.slice(0, 8) };
};
const signingKey = (day) =>
  hmac(
    hmac(
      hmac(
        hmac(`AWS4${settings.storage.secretKey}`, day),
        settings.storage.region,
      ),
      "s3",
    ),
    "aws4_request",
  );

function objectUrl(key, publicUrl = false) {
  assertOwnedKey(key);
  const endpoint = new URL(
    publicUrl ? settings.storage.publicEndpoint : settings.storage.endpoint,
  );
  const rootPath = endpoint.pathname.replace(/\/$/, "");
  const bucketPath = encode(settings.storage.bucket);
  const objectPath = key.split("/").map(encode).join("/");
  const path = `${rootPath}/${bucketPath}/${objectPath}`;
  endpoint.pathname = path;
  return endpoint;
}

function assertOwnedKey(key) {
  if (
    typeof key !== "string" ||
    !key.startsWith("content/") ||
    key.includes("..") ||
    key.includes("\\") ||
    /[\u0000-\u001f]/.test(key)
  )
    throw errors.badRequest(
      "STORAGE_KEY_INVALID",
      "Object key не принадлежит Content",
    );
}

function canonicalQuery(params) {
  return [...params.entries()]
    .map(([key, value]) => [encode(key), encode(value)])
    .sort(([keyA, valueA], [keyB, valueB]) => {
      if (keyA !== keyB) return keyA < keyB ? -1 : 1;
      if (valueA === valueB) return 0;
      return valueA < valueB ? -1 : 1;
    })
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
}

const contentDisposition = (mode, filename) =>
  `${mode}; filename="document.pdf"; filename*=UTF-8''${encodeURIComponent(
    filename,
  )}`;

function presign(
  key,
  method,
  expires,
  publicUrl = true,
  signedHeaders = {},
  responseParameters = {},
) {
  if (!settings.storage.accessKey || !settings.storage.secretKey)
    throw errors.unavailable(
      "STORAGE_NOT_CONFIGURED",
      "Object storage не настроен",
    );
  const url = objectUrl(key, publicUrl);
  const { amzDate, day } = dates();
  const scope = `${day}/${settings.storage.region}/s3/aws4_request`;
  for (const [name, value] of Object.entries(responseParameters)) {
    if (value != null && value !== "")
      url.searchParams.set(name, String(value));
  }
  url.searchParams.set("X-Amz-Algorithm", "AWS4-HMAC-SHA256");
  url.searchParams.set(
    "X-Amz-Credential",
    `${settings.storage.accessKey}/${scope}`,
  );
  url.searchParams.set("X-Amz-Date", amzDate);
  url.searchParams.set("X-Amz-Expires", String(expires));
  const headers = { host: url.host, ...signedHeaders };
  const headerNames = Object.keys(headers)
    .map((name) => name.toLowerCase())
    .sort();
  url.searchParams.set("X-Amz-SignedHeaders", headerNames.join(";"));
  const canonicalHeaders = headerNames
    .map((name) => `${name}:${String(headers[name]).trim()}\n`)
    .join("");
  const canonical = [
    method,
    url.pathname,
    canonicalQuery(url.searchParams),
    canonicalHeaders,
    headerNames.join(";"),
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonical)].join(
    "\n",
  );
  url.searchParams.set("X-Amz-Signature", hmac(signingKey(day), toSign, "hex"));
  return `${url.origin}${url.pathname}?${canonicalQuery(url.searchParams)}`;
}

async function signedFetch(url, method = "HEAD", options = {}) {
  if (!settings.storage.accessKey || !settings.storage.secretKey)
    throw errors.unavailable(
      "STORAGE_NOT_CONFIGURED",
      "Object storage не настроен",
    );
  const target = new URL(url);
  const { amzDate, day } = dates();
  const payloadHash = options.payloadHash ?? "UNSIGNED-PAYLOAD";
  const headers = {
    host: target.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    ...(options.headers ?? {}),
  };
  const signedHeaderNames = Object.keys(headers)
    .map((key) => key.toLowerCase())
    .sort();
  const canonicalHeaders = signedHeaderNames
    .map((key) => `${key}:${String(headers[key]).trim()}\n`)
    .join("");
  const canonical = [
    method,
    target.pathname,
    canonicalQuery(target.searchParams),
    canonicalHeaders,
    signedHeaderNames.join(";"),
    payloadHash,
  ].join("\n");
  const scope = `${day}/${settings.storage.region}/s3/aws4_request`;
  const signature = hmac(
    signingKey(day),
    ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonical)].join("\n"),
    "hex",
  );
  headers.authorization = [
    `AWS4-HMAC-SHA256 Credential=${settings.storage.accessKey}/${scope}`,
    `SignedHeaders=${signedHeaderNames.join(";")}`,
    `Signature=${signature}`,
  ].join(", ");
  return fetch(target, {
    method,
    headers,
    body: options.body,
    signal: AbortSignal.timeout(options.timeout ?? 15000),
  });
}

async function headBucket() {
  const endpoint = new URL(settings.storage.endpoint);
  endpoint.pathname = `${endpoint.pathname.replace(/\/$/, "")}/${encode(settings.storage.bucket)}`;
  const startedAt = Date.now();
  const response = await signedFetch(endpoint, "HEAD");
  telemetry.observe("s3_head_bucket", Date.now() - startedAt, response.ok);
  if (!response.ok)
    throw errors.unavailable(
      "STORAGE_UNAVAILABLE",
      "Bucket object storage недоступен",
    );
  return true;
}

async function headObject(key) {
  const startedAt = Date.now();
  const response = await signedFetch(objectUrl(key), "HEAD");
  telemetry.observe("s3_head_object", Date.now() - startedAt, response.ok);
  if (response.status === 404)
    throw errors.notFound(
      "UPLOAD_OBJECT_NOT_FOUND",
      "Загруженный объект не найден",
    );
  if (!response.ok)
    throw errors.unavailable(
      "STORAGE_UNAVAILABLE",
      "Object storage недоступен",
    );
  return {
    sizeBytes: Number(response.headers.get("content-length")),
    contentType: response.headers
      .get("content-type")
      ?.split(";")[0]
      ?.toLowerCase(),
    checksumSha256: response.headers.get("x-amz-meta-sha256")?.toLowerCase(),
  };
}

async function getObject(key, maxBytes) {
  const startedAt = Date.now();
  const response = await signedFetch(objectUrl(key), "GET", { timeout: 60000 });
  telemetry.observe("s3_get_object", Date.now() - startedAt, response.ok);
  if (!response.ok)
    throw errors.unavailable(
      "STORAGE_UNAVAILABLE",
      "Не удалось прочитать объект",
    );
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > maxBytes)
    throw errors.tooLarge("Файл превышает допустимый размер");
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > maxBytes)
    throw errors.tooLarge("Файл превышает допустимый размер");
  return buffer;
}

async function deleteObject(key) {
  const startedAt = Date.now();
  const response = await signedFetch(objectUrl(key), "DELETE");
  telemetry.observe(
    "s3_delete_object",
    Date.now() - startedAt,
    response.ok || response.status === 404,
  );
  return response.ok || response.status === 404;
}

async function copyObject(sourceKey, targetKey) {
  assertOwnedKey(sourceKey);
  assertOwnedKey(targetKey);
  const source = `/${encode(settings.storage.bucket)}/${sourceKey
    .split("/")
    .map(encode)
    .join("/")}`;
  const startedAt = Date.now();
  const response = await signedFetch(objectUrl(targetKey), "PUT", {
    headers: { "x-amz-copy-source": source },
  });
  telemetry.observe("s3_copy_object", Date.now() - startedAt, response.ok);
  if (!response.ok)
    throw errors.unavailable(
      "STORAGE_COPY_FAILED",
      "Не удалось переместить объект в committed-префикс",
    );
  return true;
}

async function quarantineObject(key) {
  const suffix = key.split("/").pop();
  const target = `content/quarantine/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}-${suffix}`;
  try {
    await copyObject(key, target);
  } finally {
    await deleteObject(key);
  }
  telemetry.increment("content_storage_quarantine_total");
  return target;
}

const decodeXml = (value) =>
  value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

async function* listObjectPages(prefix) {
  assertOwnedKey(prefix);
  let continuationToken;
  do {
    const url = new URL(settings.storage.endpoint);
    url.pathname = `${url.pathname.replace(/\/$/, "")}/${encode(settings.storage.bucket)}`;
    url.searchParams.set("list-type", "2");
    url.searchParams.set("prefix", prefix);
    url.searchParams.set("max-keys", "1000");
    if (continuationToken)
      url.searchParams.set("continuation-token", continuationToken);
    const response = await signedFetch(url, "GET");
    if (!response.ok)
      throw errors.unavailable(
        "STORAGE_LIST_FAILED",
        "Не удалось выполнить orphan audit",
      );
    const xml = await response.text();
    const objects = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].map(
      (match) => {
        const keyMatch = /<Key>([\s\S]*?)<\/Key>/.exec(match[1]);
        const modifiedMatch = /<LastModified>([\s\S]*?)<\/LastModified>/.exec(
          match[1],
        );
        return {
          key: decodeXml(keyMatch?.[1] ?? ""),
          lastModified: new Date(modifiedMatch?.[1] ?? 0),
        };
      },
    );
    const next =
      /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml);
    const token = next ? decodeXml(next[1]) : undefined;
    if (token && token === continuationToken)
      throw new Error("Repeated object storage cursor");
    if (!token && /<IsTruncated>true<\/IsTruncated>/.test(xml))
      throw new Error("Missing object storage cursor");
    continuationToken = token;
    yield objects;
  } while (continuationToken);
}

function createUploadRequest(key, contentType, checksumSha256) {
  const headers = {
    "content-type": contentType,
    "x-amz-meta-sha256": checksumSha256,
  };
  return {
    url: presign(
      key,
      "PUT",
      settings.storage.uploadUrlTtlSeconds,
      true,
      headers,
    ),
    requiredHeaders: headers,
  };
}

module.exports = {
  headBucket,
  headObject,
  getObject,
  deleteObject,
  copyObject,
  quarantineObject,
  listObjectPages,
  createUploadRequest,
  createUploadUrl: (key) =>
    presign(key, "PUT", settings.storage.uploadUrlTtlSeconds),
  createDownloadUrl: (key, filename = "document.pdf") =>
    presign(
      key,
      "GET",
      settings.storage.documentUrlTtlSeconds,
      true,
      {},
      {
        "response-content-type": "application/pdf",
        "response-content-disposition": contentDisposition(
          "attachment",
          filename,
        ),
      },
    ),
  createInlineUrl: (key, filename = "document.pdf") =>
    presign(
      key,
      "GET",
      settings.storage.documentUrlTtlSeconds,
      true,
      {},
      {
        "response-content-type": "application/pdf",
        "response-content-disposition": contentDisposition("inline", filename),
      },
    ),
  createPublicAssetUrl: (key) =>
    presign(key, "GET", settings.storage.signedUrlTtlSeconds),
};
