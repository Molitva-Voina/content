const crypto = require("node:crypto");
const library = require("../src/services/library-service");
const storage = require("../src/integrations/object-storage-client");
const outbox = require("../src/services/outbox-service");
const repo = require("../src/repositories/content-repository");
const { prisma } = require("../src/config/prisma");

async function main() {
  const actor = { userId: 1n, permissions: new Set(["content.publish"]) };
  const buffer = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from(`content-v8-smoke-${Date.now()}`),
  ]);
  const checksumSha256 = crypto
    .createHash("sha256")
    .update(buffer)
    .digest("hex");
  let uploadId;
  let asset;
  const quarantineBefore = new Set(
    (await storage.listObjects("content/quarantine/")).map((item) => item.key),
  );
  const expectRejectedUpload = async (rejectedBuffer, expectedCode) => {
    const rejectedChecksum = crypto
      .createHash("sha256")
      .update(rejectedBuffer)
      .digest("hex");
    const rejected = await library.createUploadSession(
      {
        kind: "BOOK_COVER",
        originalFilename: "v8-rejected.png",
        mimeType: "image/png",
        sizeBytes: rejectedBuffer.length,
        checksumSha256: rejectedChecksum,
      },
      actor,
    );
    const uploadResponse = await fetch(rejected.uploadUrl, {
      method: "PUT",
      headers: rejected.requiredHeaders,
      body: rejectedBuffer,
    });
    if (!uploadResponse.ok)
      throw new Error(`rejected-case PUT failed: ${uploadResponse.status}`);
    try {
      await library.completeUploadSession(
        rejected.uploadId,
        crypto.randomUUID(),
        actor,
      );
      throw new Error(`upload should have failed with ${expectedCode}`);
    } catch (error) {
      if (error.code !== expectedCode) throw error;
    } finally {
      await repo.deleteMany("uploadSession", {
        where: { id: rejected.uploadId },
      });
    }
  };
  try {
    const session = await library.createUploadSession(
      {
        kind: "BOOK_COVER",
        originalFilename: "v8-smoke.png",
        mimeType: "image/png",
        sizeBytes: buffer.length,
        checksumSha256,
      },
      actor,
    );
    uploadId = session.uploadId;
    const response = await fetch(session.uploadUrl, {
      method: "PUT",
      headers: session.requiredHeaders,
      body: buffer,
    });
    if (!response.ok)
      throw new Error(`presigned PUT failed: ${response.status}`);
    asset = await library.completeUploadSession(
      uploadId,
      crypto.randomUUID(),
      actor,
    );
    if (!asset.storageKey.startsWith("content/library/"))
      throw new Error("asset was not promoted to committed prefix");
    await library.softDeleteAsset(asset.id, actor);
    await outbox.publishPending();
    try {
      await storage.headObject(asset.storageKey);
      throw new Error("soft-deleted object still exists after outbox delivery");
    } catch (error) {
      if (error.code !== "UPLOAD_OBJECT_NOT_FOUND") throw error;
    }
    await expectRejectedUpload(
      Buffer.from("%PDF-1.7 spoofed as image/png"),
      "MEDIA_TYPE_UNSUPPORTED",
    );
    const eicar = Buffer.from(
      "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*",
    );
    await expectRejectedUpload(eicar, "MALWARE_DETECTED");
    try {
      await library.createUploadSession(
        {
          kind: "BOOK_COVER",
          originalFilename: "too-large.png",
          mimeType: "image/png",
          sizeBytes: 5 * 1024 * 1024 + 1,
          checksumSha256: "a".repeat(64),
        },
        actor,
      );
      throw new Error("oversized upload session should have been rejected");
    } catch (error) {
      if (error.code !== "PAYLOAD_TOO_LARGE") throw error;
    }
    process.stdout.write(
      JSON.stringify({
        status: "pass",
        uploadId,
        assetId: asset.id.toString(),
      }),
    );
  } finally {
    if (uploadId)
      await repo.deleteMany("uploadSession", { where: { id: uploadId } });
    if (asset) await repo.deleteMany("asset", { where: { id: asset.id } });
    const quarantineAfter = await storage.listObjects("content/quarantine/");
    for (const item of quarantineAfter)
      if (!quarantineBefore.has(item.key)) await storage.deleteObject(item.key);
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  process.stderr.write(`${error.stack ?? error}\n`);
  process.exitCode = 1;
});
