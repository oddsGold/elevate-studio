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
import { requireOwnedProject } from "@/server/modules/projects";
import {
  assetSourceKey,
  deleteObjects,
  fileExtension,
  headObject,
  presignPut,
} from "@/server/storage";
import type { AssetKind } from "@/server/generated/prisma/client";
import {
  MAX_UPLOAD_BYTES,
  SINGLE_UPLOAD_MAX_BYTES,
  uploadIdSchema,
  uploadPresignSchema,
} from "@/shared/schemas/upload";

export const UPLOAD_LINK_TTL_SECONDS = 3600;

const LUT_MIME_TYPES = new Set(["application/octet-stream", "text/plain"]);

export function assetKindOf(mimeType: string, filename: string): AssetKind | null {
  if (mimeType.startsWith("video/")) return "VIDEO";
  if (mimeType.startsWith("audio/")) return "AUDIO";
  if (mimeType.startsWith("image/")) return "IMAGE";
  if (mimeType.startsWith("font/") || mimeType.includes("font")) return "FONT";
  if (fileExtension(filename) === "cube" && LUT_MIME_TYPES.has(mimeType)) return "LUT";
  return null;
}

async function discard(key: string) {
  try {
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

export async function presignUpload(userId: string, input: unknown) {
  const { filename, mimeType, fileSize, targetId } = uploadPresignSchema.parse(input);
  if (fileSize > MAX_UPLOAD_BYTES) {
    throw payloadTooLarge("File too large", { code: "FILE_TOO_LARGE", maxSize: MAX_UPLOAD_BYTES });
  }
  const kind = assetKindOf(mimeType, filename);
  if (!kind) throw badRequest("Unsupported file type", { code: "UNSUPPORTED_FILE_TYPE" });

  const project = await requireOwnedProject(userId, targetId);
  assertStorageAvailable(await getAccess(userId), BigInt(fileSize));
  if (fileSize > SINGLE_UPLOAD_MAX_BYTES) {
    throw badRequest("Multipart uploads are not supported yet", {
      code: "MULTIPART_NOT_SUPPORTED",
      maxSize: SINGLE_UPLOAD_MAX_BYTES,
    });
  }

  const expiresAt = new Date(Date.now() + UPLOAD_LINK_TTL_SECONDS * 1000);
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
        expiresAt,
      },
    });
  });

  const presignedUrl = await presignPut(upload.r2Key, {
    contentType: mimeType,
    expiresIn: UPLOAD_LINK_TTL_SECONDS,
  });
  return {
    uploadId: upload.id,
    multipart: false,
    presignedUrl,
    r2Key: upload.r2Key,
    expiresAt: expiresAt.toISOString(),
  };
}

async function failUpload(uploadId: string, assetId: string, key: string) {
  await discard(key);
  await prisma.$transaction([
    prisma.upload.update({ where: { id: uploadId }, data: { status: "FAILED" } }),
    prisma.asset.update({
      where: { id: assetId },
      data: { status: "FAILED", deletedAt: new Date() },
    }),
  ]);
}

export async function completeUpload(userId: string, input: unknown) {
  const { uploadId } = uploadIdSchema.parse(input);
  const upload = await requirePendingUpload(userId, uploadId);
  const { asset } = upload;
  await requireOwnedProject(asset.ownerId, asset.projectId).catch(async (err) => {
    await failUpload(upload.id, asset.id, upload.r2Key);
    throw err;
  });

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

  try {
    assertStorageAvailable(await getAccess(asset.ownerId), upload.sizeBytes);
  } catch (err) {
    await failUpload(upload.id, asset.id, upload.r2Key);
    throw err;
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
  await discard(upload.r2Key);
  await prisma.$transaction([
    prisma.upload.update({ where: { id: upload.id }, data: { status: "ABORTED" } }),
    prisma.asset.update({
      where: { id: upload.assetId },
      data: { status: "FAILED", deletedAt: new Date() },
    }),
  ]);
}
