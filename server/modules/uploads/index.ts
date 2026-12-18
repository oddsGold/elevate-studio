import "server-only";
import { prisma } from "@/server/db";
import {
  badRequest,
  conflict,
  notFound,
  payloadTooLarge,
  unprocessable,
} from "@/server/http/errors";
import { assertStorageAvailable, getAccess } from "@/server/modules/access";
import { queueAssetProcessing } from "@/server/modules/processing";
import { requireOwnedProject } from "@/server/modules/projects";
import { assertUploadsOpen } from "@/server/modules/system";
import {
  abortMultipartUpload,
  assetSourceKey,
  completeMultipartUpload,
  createMultipartUpload,
  deleteObjects,
  headObject,
  presignPut,
  presignUploadPart,
  readObjectStart,
  storageErrorOf,
} from "@/server/storage";
import { assetKindOf, checkContent, CONTENT_CHECK_BYTES, SUPPORTED_EXTENSIONS } from "./formats";

export { assetKindOf } from "./formats";
import {
  MAX_UPLOAD_BYTES,
  SINGLE_UPLOAD_MAX_BYTES,
  UPLOAD_PART_BYTES,
  uploadCompleteSchema,
  uploadIdSchema,
  uploadPresignSchema,
} from "@/shared/schemas/upload";

export const UPLOAD_LINK_TTL_SECONDS = 3600;
export const UPLOAD_PART_LINK_TTL_SECONDS = 24 * 3600;

async function discard(key: string, multipartId?: string | null) {
  try {
    if (multipartId) {
      await abortMultipartUpload(key, multipartId).catch((err) => {
        if (storageErrorOf(err)?.code !== "NoSuchUpload") throw err;
      });
    }
    await deleteObjects([key]);
  } catch (err) {
    console.error(`Failed to delete upload ${key}:`, err);
  }
}

async function requirePendingUpload(userId: string, uploadId: string) {
  const upload = await prisma.upload.findFirst({
    where: { id: uploadId, userId },
    include: { asset: true },
  });
  if (!upload) throw notFound("Upload");
  if (upload.status !== "PENDING") {
    throw conflict("Upload is no longer pending", {
      code: "UPLOAD_NOT_PENDING",
      uploadStatus: upload.status,
    });
  }
  return upload;
}

type UploadOptions = { unlimited?: boolean };

export async function presignUpload(
  userId: string,
  input: unknown,
  { unlimited = false }: UploadOptions = {},
) {
  const { filename, mimeType, fileSize, targetId } = uploadPresignSchema.parse(input);
  await assertUploadsOpen();
  if (fileSize > MAX_UPLOAD_BYTES) {
    throw payloadTooLarge("File too large", { code: "FILE_TOO_LARGE", maxSize: MAX_UPLOAD_BYTES });
  }
  const kind = assetKindOf(mimeType, filename);
  if (!kind) {
    throw badRequest("Unsupported file type", {
      code: "UNSUPPORTED_FILE_TYPE",
      supported: SUPPORTED_EXTENSIONS,
    });
  }

  const project = await requireOwnedProject(userId, targetId);
  if (!unlimited) assertStorageAvailable(await getAccess(userId), BigInt(fileSize));

  const multipart = fileSize > SINGLE_UPLOAD_MAX_BYTES;
  const partCount = multipart ? Math.ceil(fileSize / UPLOAD_PART_BYTES) : null;
  const linkTtl = multipart ? UPLOAD_PART_LINK_TTL_SECONDS : UPLOAD_LINK_TTL_SECONDS;
  const expiresAt = new Date(Date.now() + linkTtl * 1000);
  const upload = await prisma.$transaction(async (tx) => {
    const asset = await tx.asset.create({
      data: {
        projectId: project.id,
        ownerId: project.ownerId,
        uploadedById: userId,
        kind,
        originalName: filename,
        mimeType,
        sizeBytes: BigInt(fileSize),
        sourceKey: "",
      },
    });
    const sourceKey = assetSourceKey(project.ownerId, project.id, asset.id, filename);
    await tx.asset.update({ where: { id: asset.id }, data: { sourceKey } });
    return tx.upload.create({
      data: {
        userId,
        assetId: asset.id,
        r2Key: sourceKey,
        sizeBytes: BigInt(fileSize),
        partCount,
        expiresAt,
      },
    });
  });

  if (partCount) {
    let multipartId: string;
    try {
      multipartId = await createMultipartUpload(upload.r2Key, mimeType);
    } catch (err) {
      await failUpload(upload.id, upload.assetId, upload.r2Key);
      throw err;
    }
    await prisma.upload.update({ where: { id: upload.id }, data: { r2UploadId: multipartId } });
    const partUrls = await Promise.all(
      Array.from({ length: partCount }, async (_, i) => ({
        partNumber: i + 1,
        presignedUrl: await presignUploadPart(upload.r2Key, multipartId, i + 1, linkTtl),
      })),
    );
    return {
      uploadId: upload.id,
      multipart: true as const,
      partUrls,
      partSize: UPLOAD_PART_BYTES,
      r2Key: upload.r2Key,
      expiresAt: expiresAt.toISOString(),
    };
  }

  const presignedUrl = await presignPut(upload.r2Key, {
    contentType: mimeType,
    expiresIn: linkTtl,
  });
  return {
    uploadId: upload.id,
    multipart: false as const,
    presignedUrl,
    r2Key: upload.r2Key,
    expiresAt: expiresAt.toISOString(),
  };
}

async function failUpload(
  uploadId: string,
  assetId: string,
  key: string,
  multipartId?: string | null,
) {
  await discard(key, multipartId);
  await prisma.$transaction([
    prisma.upload.update({ where: { id: uploadId }, data: { status: "FAILED" } }),
    prisma.asset.update({
      where: { id: assetId },
      data: { status: "FAILED", deletedAt: new Date() },
    }),
  ]);
}

function checkParts(parts: { partNumber: number }[] | undefined, partCount: number) {
  const numbers = new Set(parts?.map((part) => part.partNumber));
  const complete =
    parts?.length === partCount &&
    numbers.size === partCount &&
    [...numbers].every((n) => n <= partCount);
  if (!complete) {
    throw badRequest("Parts do not match the upload", { code: "INVALID_PARTS", partCount });
  }
}

async function assembleParts(
  upload: { id: string; assetId: string; r2Key: string; r2UploadId: string },
  parts: { partNumber: number; etag: string }[],
) {
  try {
    await completeMultipartUpload(
      upload.r2Key,
      upload.r2UploadId,
      parts.map((part) => ({ ...part, etag: `"${part.etag.replace(/"/g, "")}"` })),
    );
  } catch (err) {
    const storageError = storageErrorOf(err);
    if (!storageError) throw err;
    if (storageError.code === "NoSuchUpload" || storageError.status === 404) {
      // Already assembled by an earlier complete that failed afterwards.
      if (await headObject(upload.r2Key)) return;
      await failUpload(upload.id, upload.assetId, upload.r2Key);
      throw unprocessable("Upload has expired", { code: "UPLOAD_EXPIRED" });
    }
    if (storageError.status === 400) {
      throw unprocessable("Not all parts were uploaded", {
        code: "PARTS_NOT_UPLOADED",
        storageCode: storageError.code,
      });
    }
    throw err;
  }
}

export async function completeUpload(
  userId: string,
  input: unknown,
  { unlimited = false }: UploadOptions = {},
) {
  const { uploadId, parts } = uploadCompleteSchema.parse(input);
  const upload = await requirePendingUpload(userId, uploadId);
  const { asset } = upload;
  await requireOwnedProject(asset.ownerId, asset.projectId).catch(async (err) => {
    await failUpload(upload.id, asset.id, upload.r2Key, upload.r2UploadId);
    throw err;
  });

  if (upload.r2UploadId && upload.partCount) {
    checkParts(parts, upload.partCount);
    await assembleParts({ ...upload, r2UploadId: upload.r2UploadId }, parts!);
  }

  const head = await headObject(upload.r2Key);
  if (!head) {
    throw unprocessable("File was not uploaded", { code: "FILE_NOT_UPLOADED" });
  }
  if (BigInt(head.size) !== upload.sizeBytes) {
    await failUpload(upload.id, asset.id, upload.r2Key);
    throw unprocessable("Uploaded file size does not match", {
      code: "SIZE_MISMATCH",
      expected: Number(upload.sizeBytes),
      actual: head.size,
    });
  }

  const content = await checkContent(
    asset.kind,
    await readObjectStart(upload.r2Key, CONTENT_CHECK_BYTES),
  );
  if (!content.ok) {
    await failUpload(upload.id, asset.id, upload.r2Key);
    throw unprocessable("File content does not match its type", {
      code: "CONTENT_MISMATCH",
      detectedType: content.detectedType,
    });
  }

  if (!unlimited) {
    try {
      assertStorageAvailable(await getAccess(asset.ownerId), upload.sizeBytes);
    } catch (err) {
      await failUpload(upload.id, asset.id, upload.r2Key);
      throw err;
    }
  }

  const completed = await prisma.$transaction(async (tx) => {
    const { count } = await tx.upload.updateMany({
      where: { id: upload.id, status: "PENDING" },
      data: { status: "COMPLETED" },
    });
    if (count === 0) return false;
    await tx.asset.update({ where: { id: asset.id }, data: { status: "READY" } });
    await tx.project.update({
      where: { id: asset.projectId },
      data: { sizeBytes: { increment: upload.sizeBytes } },
    });
    await tx.user.update({
      where: { id: asset.ownerId },
      data: { storageUsedBytes: { increment: upload.sizeBytes } },
    });
    return true;
  });
  if (!completed) throw conflict("Upload is no longer pending", { code: "UPLOAD_NOT_PENDING" });

  try {
    await queueAssetProcessing(asset, undefined, { billable: !unlimited });
  } catch (err) {
    console.error(`Failed to queue processing of asset ${asset.id}:`, err);
  }

  return {
    fileId: asset.id,
    filename: asset.originalName,
    fileSize: Number(asset.sizeBytes),
    mimeType: asset.mimeType,
  };
}

export async function abortUpload(userId: string, input: unknown) {
  const { uploadId } = uploadIdSchema.parse(input);
  const upload = await requirePendingUpload(userId, uploadId);
  await discard(upload.r2Key, upload.r2UploadId);
  await prisma.$transaction([
    prisma.upload.update({ where: { id: upload.id }, data: { status: "ABORTED" } }),
    prisma.asset.update({
      where: { id: upload.assetId },
      data: { status: "FAILED", deletedAt: new Date() },
    }),
  ]);
}
