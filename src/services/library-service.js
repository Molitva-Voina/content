const { requireLandingPermission } = require("./landing-access");
const crypto = require("node:crypto");
const path = require("node:path");
const {
  tagFilter,
  validateTagIds,
  requireStoredTags,
} = require("./catalog-tags");
const repo = require("../repositories/content-repository");
const storage = require("../integrations/object-storage-client");
const scanner = require("../integrations/malware-scanner-client");
const settings = require("../config/settings");
const { errors } = require("../errors/app-error");
const {
  auditedCreate,
  versionedUpdate,
  deleteDraft,
} = require("./crud-service");
const { only, string, id, enumValue, integer, boolean } = require("../utils/validation");
const { searchContains } = require("../utils/query");
const outbox = require("./outbox-service");
const telemetry = require("./telemetry-service");

const assetRules = {
  BOOK_COVER: {
    mimes: ["image/jpeg", "image/png", "image/webp"],
    max: () => settings.storage.coverMaxBytes,
    folder: "cover",
    scope: "library",
    extensions: {
      "image/jpeg": "jpg",
      "image/png": "png",
      "image/webp": "webp",
    },
  },
  BOOK_DOCUMENT: {
    mimes: ["application/pdf"],
    max: () => settings.storage.documentMaxBytes,
    folder: "document",
    scope: "library",
    extensions: { "application/pdf": "pdf" },
  },
  LANDING_IMAGE: {
    mimes: ["image/jpeg", "image/png", "image/webp"],
    max: () => settings.storage.coverMaxBytes,
    folder: "image",
    scope: "cms",
    extensions: {
      "image/jpeg": "jpg",
      "image/png": "png",
      "image/webp": "webp",
    },
  },
  LANDING_VIDEO_POSTER: {
    mimes: ["image/jpeg", "image/png", "image/webp"],
    max: () => settings.storage.coverMaxBytes,
    folder: "poster",
    scope: "cms",
    extensions: {
      "image/jpeg": "jpg",
      "image/png": "png",
      "image/webp": "webp",
    },
  },
  LANDING_DOCUMENT: {
    mimes: ["application/pdf"],
    max: () => settings.storage.documentMaxBytes,
    folder: "document",
    scope: "cms",
    extensions: { "application/pdf": "pdf" },
  },
};

const clean = (data) =>
  Object.fromEntries(
    Object.entries(data).filter(([, value]) => value !== undefined),
  );
const publicBookSelect = {
  tagIds: true,
  id: true,
  name: true,
  description: true,
  categoryId: true,
  publishedAt: true,
  updatedAt: true,
  cover: { select: { id: true, mimeType: true, sizeBytes: true } },
  document: {
    select: {
      id: true,
      originalFilename: true,
      mimeType: true,
      sizeBytes: true,
    },
  },
  category: { select: { id: true, name: true, slug: true, sortOrder: true } },
};
const bookInput = (input, patch = false) => {
  only(input, [
    "tagIds",
    "name",
    "description",
    "categoryId",
    "coverAssetId",
    "documentAssetId",
    ...(patch ? ["expectedUpdatedAt"] : []),
  ]);
  return clean({
    tagIds: input.tagIds,
    name: string(input.name, "name", { required: !patch, max: 250 }),
    description: string(input.description, "description", {
      max: 50000,
      nullable: true,
    }),
    categoryId:
      input.categoryId === null
        ? null
        : input.categoryId === undefined
          ? undefined
          : id(input.categoryId, "categoryId"),
    coverAssetId:
      input.coverAssetId === null
        ? null
        : input.coverAssetId === undefined
          ? undefined
          : id(input.coverAssetId, "coverAssetId"),
    documentAssetId:
      input.documentAssetId === null
        ? null
        : input.documentAssetId === undefined
          ? undefined
          : id(input.documentAssetId, "documentAssetId"),
  });
};

async function validateAssetForBook(assetId, expectedKind) {
  if (assetId == null) return null;
  const asset = await repo.findFirst("asset", {
    where: { id: assetId, kind: expectedKind, deletedAt: null },
  });
  if (!asset)
    throw errors.unprocessable(
      "ASSET_INVALID",
      `Требуется активный asset типа ${expectedKind}`,
    );
  return asset;
}

async function validateCategory(categoryId) {
  if (categoryId == null) return null;
  const category = await repo.findUnique("libraryCategory", { where: { id: categoryId } });
  if (!category) throw errors.unprocessable("LIBRARY_CATEGORY_INVALID", "Категория библиотеки не найдена");
  return category;
}

async function listCategories({ admin = false } = {}) {
  return repo.findMany("libraryCategory", {
    where: admin ? {} : { isActive: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
}

async function createCategory(input) {
  only(input, ["name", "slug", "sortOrder", "isActive"]);
  return repo.create("libraryCategory", {
    data: {
      name: string(input.name, "name", { required: true, max: 150 }),
      slug: string(input.slug, "slug", { required: true, max: 160, pattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/ }),
      sortOrder: integer(input.sortOrder, "sortOrder", { min: 0, max: 100000 }) ?? 0,
      isActive: boolean(input.isActive, "isActive") ?? true,
    },
  });
}

async function updateCategory(categoryId, input) {
  only(input, ["name", "slug", "sortOrder", "isActive"]);
  const current = await repo.findUnique("libraryCategory", { where: { id: categoryId } });
  if (!current) throw errors.notFound("LIBRARY_CATEGORY_NOT_FOUND", "Категория не найдена");
  return repo.update("libraryCategory", {
    where: { id: categoryId },
    data: clean({
      name: string(input.name, "name", { max: 150 }),
      slug: string(input.slug, "slug", { max: 160, pattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/ }),
      sortOrder: integer(input.sortOrder, "sortOrder", { min: 0, max: 100000 }),
      isActive: boolean(input.isActive, "isActive"),
    }),
  });
}

async function deleteCategory(categoryId) {
  const used = await repo.count("libraryBook", { where: { categoryId } });
  if (used) throw errors.conflict("LIBRARY_CATEGORY_IN_USE", "Сначала перенесите книги из этой категории");
  await repo.delete("libraryCategory", { where: { id: categoryId } });
}

const readerCutoff = () => new Date(Date.now() - 30 * 86400000);

async function recordBookRead(bookId, userId) {
  await repo.transaction(async (tx) => {
    const book = await tx.libraryBook.findFirst({
      where: {
        id: bookId,
        status: "PUBLISHED",
        documentAssetId: { not: null },
      },
      select: { id: true },
    });
    if (!book) throw errors.notFound();
    await tx.libraryBookReader.deleteMany({
      where: { lastReadAt: { lt: readerCutoff() } },
    });
    const lastReadAt = new Date();
    await tx.libraryBookReader.upsert({
      where: { bookId_userId: { bookId, userId } },
      create: { bookId, userId, lastReadAt },
      update: { lastReadAt },
    });
  });
}

async function listPublishedBooks(filters, pagination) {
  const where = { status: "PUBLISHED", ...tagFilter(filters.tagId) };
  if (filters.category) where.category = { slug: filters.category, isActive: true };
  if (filters.q) {
    const contains = searchContains(string(filters.q, "q", { required: true, max: 150 }));
    where.OR = [{ name: contains }, { description: contains }];
  }
  const [items, total] = await Promise.all([
    repo.findMany("libraryBook", {
      where,
      select:
        filters.readers === "30d"
          ? {
              ...publicBookSelect,
              _count: {
                select: {
                  readers: { where: { lastReadAt: { gte: readerCutoff() } } },
                },
              },
            }
          : publicBookSelect,
      skip: pagination.skip,
      take: pagination.limit,
      orderBy: [{ [pagination.sort]: pagination.order }, { id: pagination.order }],
    }),
    repo.count("libraryBook", { where }),
  ]);
  if (filters.readers === "30d")
    return {
      items: items.map(({ _count, ...book }) => ({
        ...book,
        readerCount: _count.readers,
      })),
      total,
    };
  return { items, total };
}

async function getPublishedBook(bookId) {
  const book = await repo.findFirst("libraryBook", {
    where: { id: bookId, status: "PUBLISHED" },
    select: publicBookSelect,
  });
  if (!book) throw errors.notFound("BOOK_NOT_FOUND", "Книга не найдена");
  return book;
}

async function listAdminBooks(filters, pagination) {
  const where = {};
  if (filters.status)
    where.status = enumValue(filters.status, "status", [
      "DRAFT",
      "IN_REVIEW",
      "REJECTED",
      "PUBLISHED",
      "ARCHIVED",
    ]);
  if (filters.q)
    where.OR = [
      { name: { contains: filters.q, mode: "insensitive" } },
      { description: { contains: filters.q, mode: "insensitive" } },
    ];
  const [items, total] = await Promise.all([
    repo.findMany("libraryBook", {
      where,
      skip: pagination.skip,
      take: pagination.limit,
      orderBy: { [pagination.sort]: pagination.order },
      include: { cover: true, document: true, category: true },
    }),
    repo.count("libraryBook", { where }),
  ]);
  return { items, total };
}

async function getAdminBook(bookId) {
  const book = await repo.findUnique("libraryBook", {
    where: { id: bookId },
    include: { cover: true, document: true, category: true },
  });
  if (!book) throw errors.notFound("BOOK_NOT_FOUND", "Книга не найдена");
  return book;
}

async function createBook(input, actor) {
  const data = bookInput(input);
  await validateTagIds(data.tagIds);
  await Promise.all([
    validateAssetForBook(data.coverAssetId, "BOOK_COVER"),
    validateAssetForBook(data.documentAssetId, "BOOK_DOCUMENT"),
    validateCategory(data.categoryId),
  ]);
  return auditedCreate(
    "libraryBook",
    { ...data, createdByUserId: actor.userId },
    "LIBRARY_BOOK",
    actor,
    { cover: true, document: true, category: true },
  );
}

async function updateBook(bookId, input, actor) {
  const data = bookInput(input, true);
  if (data.tagIds !== undefined) await validateTagIds(data.tagIds);
  await Promise.all([
    validateAssetForBook(data.coverAssetId, "BOOK_COVER"),
    validateAssetForBook(data.documentAssetId, "BOOK_DOCUMENT"),
    validateCategory(data.categoryId),
  ]);
  return versionedUpdate(
    "libraryBook",
    bookId,
    input.expectedUpdatedAt,
    { ...data, updatedByUserId: actor.userId },
    {
      entityType: "LIBRARY_BOOK",
      actor,
      assertCurrent: data.tagIds === undefined ? requireStoredTags : undefined,
    },
  );
}

const deleteBook = (bookId, actor) =>
  deleteDraft("libraryBook", bookId, { entityType: "LIBRARY_BOOK", actor });

function checkUploadPermission(kind, actor) {
  if (kind === "LANDING_IMAGE") return requireLandingPermission(actor);
  if (
    !actor.permissions.has("content.catalog.manage") &&
    !actor.permissions.has("content.cms.manage")
  )
    throw errors.forbidden(
      "PERMISSION_DENIED",
      "Нет доступа к загрузке этого типа файла",
    );
}

async function createUploadSession(input, actor) {
  only(input, [
    "kind",
    "originalFilename",
    "mimeType",
    "sizeBytes",
    "checksumSha256",
  ]);
  const kind = enumValue(input.kind, "kind", Object.keys(assetRules), true);
  checkUploadPermission(kind, actor);
  const filename = path
    .basename(
      string(input.originalFilename, "originalFilename", {
        required: true,
        max: 255,
      }),
    )
    .replace(/[\x00-\x1f]/g, "_");
  const mimeType = string(input.mimeType, "mimeType", {
    required: true,
    max: 150,
  }).toLowerCase();
  const sizeBytes = Number(input.sizeBytes);
  const checksumSha256 = string(input.checksumSha256, "checksumSha256", {
    required: true,
    pattern: /^[a-fA-F0-9]{64}$/,
    max: 64,
  }).toLowerCase();
  const rule = assetRules[kind];
  if (!rule.mimes.includes(mimeType))
    throw errors.unsupported(`MIME ${mimeType} не разрешён для ${kind}`);
  if (
    !Number.isSafeInteger(sizeBytes) ||
    sizeBytes < 1 ||
    sizeBytes > rule.max()
  )
    throw errors.tooLarge("Некорректный или превышенный размер файла");
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const filenameWithExtension = `${crypto.randomUUID()}.${rule.extensions[mimeType]}`;
  const storageKey = `content/tmp/${rule.scope}/${rule.folder}/${year}/${month}/${filenameWithExtension}`;
  const session = await repo.create("uploadSession", {
    data: {
      kind,
      storageKey,
      originalFilename: filename,
      expectedMimeType: mimeType,
      expectedSizeBytes: BigInt(sizeBytes),
      expectedSha256: checksumSha256,
      uploadedByUserId: actor.userId,
      expiresAt: new Date(
        Date.now() + settings.storage.uploadUrlTtlSeconds * 1000,
      ),
    },
  });
  const upload = storage.createUploadRequest(
    storageKey,
    mimeType,
    checksumSha256,
  );
  telemetry.increment("content_upload_sessions_total", { kind });
  return {
    uploadId: session.id,
    storageKey,
    uploadUrl: upload.url,
    requiredHeaders: upload.requiredHeaders,
    expiresAt: session.expiresAt,
  };
}

async function completeUploadSession(uploadId, idempotencyKey, actor) {
  if (!idempotencyKey || idempotencyKey.length > 200)
    throw errors.badRequest(
      "IDEMPOTENCY_KEY_REQUIRED",
      "Требуется Idempotency-Key",
    );
  const session = await repo.findUnique("uploadSession", {
    where: { id: uploadId },
    include: { completedAsset: true },
  });
  if (!session)
    throw errors.notFound(
      "UPLOAD_SESSION_NOT_FOUND",
      "Upload session не найдена",
    );
  if (session.uploadedByUserId !== actor.userId)
    throw errors.forbidden(
      "UPLOAD_SESSION_FORBIDDEN",
      "Upload session принадлежит другому пользователю",
    );
  checkUploadPermission(session.kind, actor);
  if (session.completedAsset) return session.completedAsset;
  if (session.expiresAt < new Date())
    throw errors.conflict("UPLOAD_SESSION_EXPIRED", "Upload session истекла");
  const rule = assetRules[session.kind];
  const head = await storage.headObject(session.storageKey);
  if (head.sizeBytes !== Number(session.expectedSizeBytes)) {
    await storage.deleteObject(session.storageKey);
    throw errors.unprocessable(
      "ASSET_SIZE_MISMATCH",
      "Размер файла не совпадает с заявленным",
    );
  }
  if (head.contentType !== session.expectedMimeType) {
    await storage.quarantineObject(session.storageKey);
    throw errors.unsupported(
      "Загруженный Content-Type не соответствует upload session",
    );
  }
  const buffer = await storage.getObject(session.storageKey, rule.max());
  const checksum = crypto.createHash("sha256").update(buffer).digest("hex");
  if (
    checksum !== session.expectedSha256 ||
    (head.checksumSha256 && head.checksumSha256 !== checksum)
  ) {
    await storage.quarantineObject(session.storageKey);
    throw errors.unprocessable(
      "ASSET_CHECKSUM_MISMATCH",
      "SHA-256 файла не совпадает",
    );
  }
  try {
    const scanStartedAt = Date.now();
    await scanner.scan(buffer);
    telemetry.observe("malware_scan", Date.now() - scanStartedAt, true, {
      kind: session.kind,
    });
  } catch (error) {
    telemetry.increment("content_malware_scan_rejected_total", {
      kind: session.kind,
    });
    await storage.quarantineObject(session.storageKey);
    throw error;
  }
  const detectedMime = scanner.detectMime(buffer);
  if (
    detectedMime !== session.expectedMimeType ||
    !rule.mimes.includes(detectedMime)
  ) {
    await storage.quarantineObject(session.storageKey);
    throw errors.unsupported(
      "Фактический MIME/signature файла не соответствует заявленному",
    );
  }
  const committedKey = session.storageKey.replace(
    /^content\/tmp\//,
    "content/",
  );
  await storage.copyObject(session.storageKey, committedKey);
  const committedHead = await storage.headObject(committedKey);
  if (
    committedHead.sizeBytes !== Number(session.expectedSizeBytes) ||
    committedHead.contentType !== detectedMime
  ) {
    await storage.quarantineObject(committedKey);
    throw errors.unprocessable(
      "ASSET_PROMOTION_INVALID",
      "Проверка committed-объекта не пройдена",
    );
  }
  return repo.transaction(async (tx) => {
    const fresh = await repo.findUnique(
      "uploadSession",
      { where: { id: uploadId }, include: { completedAsset: true } },
      tx,
    );
    if (fresh.completedAsset) return fresh.completedAsset;
    const asset = await repo.create(
      "asset",
      {
        data: {
          kind: fresh.kind,
          storageKey: committedKey,
          originalFilename: fresh.originalFilename,
          mimeType: detectedMime,
          sizeBytes: fresh.expectedSizeBytes,
          checksumSha256: checksum,
          uploadedByUserId: actor.userId,
        },
      },
      tx,
    );
    await repo.update(
      "uploadSession",
      {
        where: { id: uploadId },
        data: { completedAssetId: asset.id, completedAt: new Date() },
      },
      tx,
    );
    await repo.create(
      "workflowEvent",
      {
        data: {
          entityType: "ASSET",
          entityId: asset.id,
          action: "CREATED",
          actorUserId: actor.userId,
          metadata: {
            kind: asset.kind,
            requestId: actor.requestId ?? null,
          },
        },
      },
      tx,
    );
    await outbox.record(tx, "content.storage.delete", {
      storageKey: fresh.storageKey,
    });
    telemetry.increment("content_upload_committed_total", {
      kind: session.kind,
    });
    return asset;
  });
}

async function getAsset(assetId) {
  const asset = await repo.findUnique("asset", { where: { id: assetId } });
  if (!asset) throw errors.notFound("ASSET_NOT_FOUND", "Asset не найден");
  return asset;
}

async function softDeleteAsset(assetId, actor) {
  const asset = await repo.findUnique("asset", {
    where: { id: assetId },
    include: {
      _count: {
        select: {
          bookCovers: true,
          bookDocuments: true,
          pageRevisions: true,
        },
      },
    },
  });
  if (!asset) throw errors.notFound("ASSET_NOT_FOUND", "Asset не найден");
  if (
    asset._count.bookCovers ||
    asset._count.bookDocuments ||
    asset._count.pageRevisions
  )
    throw errors.conflict(
      "ASSET_IN_USE",
      "Asset используется опубликованным контентом",
    );
  if (asset.kind === "LANDING_IMAGE") requireLandingPermission(actor);
  if (asset.deletedAt) return asset;
  return repo.transaction(async (tx) => {
    const deleted = await repo.update(
      "asset",
      {
        where: { id: assetId },
        data: { deletedAt: new Date(), deletedByUserId: actor.userId },
      },
      tx,
    );
    await repo.create(
      "workflowEvent",
      {
        data: {
          entityType: "ASSET",
          entityId: asset.id,
          action: "DELETED",
          actorUserId: actor.userId,
          metadata: {
            kind: asset.kind,
            requestId: actor.requestId ?? null,
          },
        },
      },
      tx,
    );
    await outbox.record(tx, "content.storage.delete", {
      storageKey: asset.storageKey,
    });
    return deleted;
  });
}

async function createDocumentDownloadUrl(bookId, disposition = "attachment") {
  const book = await repo.findFirst("libraryBook", {
    where: { id: bookId, status: "PUBLISHED" },
    include: { document: true },
  });
  if (!book) throw errors.notFound("BOOK_NOT_FOUND", "Книга не найдена");
  if (!book.document || book.document.deletedAt)
    throw errors.notFound(
      "BOOK_DOCUMENT_NOT_FOUND",
      "Документ книги не найден",
    );
  return {
    url:
      disposition === "inline"
        ? storage.createInlineUrl(
            book.document.storageKey,
            book.document.originalFilename,
          )
        : storage.createDownloadUrl(
            book.document.storageKey,
            book.document.originalFilename,
          ),
    expiresIn: settings.storage.documentUrlTtlSeconds,
    disposition: disposition === "inline" ? "inline" : "attachment",
    filename: book.document.originalFilename,
    mimeType: book.document.mimeType,
  };
}

async function createCoverUrl(bookId) {
  const book = await repo.findFirst("libraryBook", {
    where: { id: bookId, status: "PUBLISHED" },
    include: { cover: true },
  });
  if (!book) throw errors.notFound("BOOK_NOT_FOUND", "Книга не найдена");
  if (!book.cover || book.cover.deletedAt)
    throw errors.notFound("BOOK_COVER_NOT_FOUND", "Обложка книги не найдена");
  return storage.createPublicAssetUrl(book.cover.storageKey);
}

async function createAssetPublicUrl(assetId) {
  const asset = await repo.findFirst("asset", {
    where: {
      id: assetId,
      deletedAt: null,
      kind: {
        in: ["LANDING_IMAGE", "LANDING_VIDEO_POSTER", "LANDING_DOCUMENT"],
      },
    },
  });
  if (!asset) throw errors.notFound("ASSET_NOT_FOUND", "Asset не найден");
  return {
    assetId: asset.id,
    url: storage.createPublicAssetUrl(asset.storageKey),
    expiresIn: settings.storage.signedUrlTtlSeconds,
    mimeType: asset.mimeType,
  };
}

module.exports = {
  recordBookRead,
  listCategories,
  createCategory,
  updateCategory,
  deleteCategory,
  listPublishedBooks,
  getPublishedBook,
  listAdminBooks,
  getAdminBook,
  createBook,
  updateBook,
  deleteBook,
  createUploadSession,
  completeUploadSession,
  getAsset,
  validateAssetForBook,
  softDeleteAsset,
  createDocumentDownloadUrl,
  createCoverUrl,
  createAssetPublicUrl,
};
