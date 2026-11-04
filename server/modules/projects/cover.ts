import "server-only";
import { randomBytes } from "node:crypto";
import { fileTypeFromBuffer } from "file-type";
import { prisma } from "@/server/db";
import { badRequest, conflict, payloadTooLarge, unprocessable } from "@/server/http/errors";
import {
  deleteObjects,
  headObject,
  isProjectCoverKey,
  presignPut,
  projectCoverKey,
  readObjectStart,
} from "@/server/storage";
import {
  MAX_PROJECT_COVER_BYTES,
  PROJECT_COVER_TYPES,
  projectCoverCompleteSchema,
  projectCoverPresignSchema,
} from "@/shared/schemas/project";
import { requireOwnedProject } from "./index";

export const PROJECT_COVER_UPLOAD_TTL_SECONDS = 300;

const CONTENT_CHECK_BYTES = 4100;
const MAX_COMMIT_ATTEMPTS = 5;

const DETECTED_EXTENSIONS = new Map<string, string>([
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
  ["image/png", "png"],
  ["image/apng", "png"],
]);

async function discard(key: string) {
  try {
    await deleteObjects([key]);
  } catch (err) {
    console.error(`Failed to delete project cover ${key}:`, err);
  }
}

export async function presignProjectCover(userId: string, projectId: string, input: unknown) {
  const { mimeType } = projectCoverPresignSchema.parse(input);
  const project = await requireOwnedProject(userId, projectId);
  const key = projectCoverKey(
    userId,
    project.id,
    randomBytes(12).toString("hex"),
    PROJECT_COVER_TYPES[mimeType],
  );
  const url = await presignPut(key, {
    contentType: mimeType,
    expiresIn: PROJECT_COVER_UPLOAD_TTL_SECONDS,
  });
  return { url, r2Key: key, expiresIn: PROJECT_COVER_UPLOAD_TTL_SECONDS };
}

export async function completeProjectCover(userId: string, projectId: string, input: unknown) {
  const { r2Key } = projectCoverCompleteSchema.parse(input);
  let project = await requireOwnedProject(userId, projectId);

  if (!isProjectCoverKey(userId, project.id, r2Key)) {
    throw badRequest("Invalid project cover key", { code: "INVALID_COVER_KEY" });
  }
  if (r2Key === project.thumbKey) return project;

  const head = await headObject(r2Key);
  if (!head) {
    throw unprocessable("Project cover was not uploaded", { code: "COVER_NOT_UPLOADED" });
  }
  if (head.size > MAX_PROJECT_COVER_BYTES) {
    await discard(r2Key);
    throw payloadTooLarge("Project cover is too large", {
      code: "COVER_TOO_LARGE",
      maxBytes: MAX_PROJECT_COVER_BYTES,
      size: head.size,
    });
  }

  const detected = await fileTypeFromBuffer(await readObjectStart(r2Key, CONTENT_CHECK_BYTES));
  const detectedType = detected?.mime ?? null;
  if (!detectedType || DETECTED_EXTENSIONS.get(detectedType) !== r2Key.split(".").pop()) {
    await discard(r2Key);
    throw unprocessable("Project cover content does not match its type", {
      code: "CONTENT_MISMATCH",
      detectedType,
    });
  }

  for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt++) {
    const previous = project;
    if (previous.thumbKey === r2Key) return previous;
    const delta = head.size - previous.thumbSizeBytes;
    const committed = await prisma.$transaction(async (tx) => {
      const { count } = await tx.project.updateMany({
        where: { id: previous.id, deletedAt: null, thumbKey: previous.thumbKey },
        data: {
          thumbKey: r2Key,
          thumbSizeBytes: head.size,
          sizeBytes: { increment: delta },
          updatedAt: previous.updatedAt,
        },
      });
      if (count === 0) return false;
      if (delta !== 0) {
        await tx.user.update({
          where: { id: userId },
          data: { storageUsedBytes: { increment: delta } },
        });
      }
      return true;
    });

    if (committed) {
      if (previous.thumbKey) await discard(previous.thumbKey);
      return requireOwnedProject(userId, previous.id);
    }

    try {
      project = await requireOwnedProject(userId, previous.id);
    } catch (err) {
      await discard(r2Key);
      throw err;
    }
  }

  await discard(r2Key);
  throw conflict("Project cover is being changed from another tab", { code: "COVER_CONFLICT" });
}
