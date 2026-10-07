import "server-only";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/server/db";
import { badRequest, conflict, payloadTooLarge, unprocessable } from "@/server/http/errors";
import {
  deleteObjects,
  headObject,
  presignGet,
  presignPut,
  projectDataKey,
  projectDataRevision,
} from "@/server/storage";
import type { Project } from "@/server/generated/prisma/client";
import {
  MAX_PROJECT_DATA_BYTES,
  projectDataCompleteSchema,
  type ProjectDataComplete,
} from "@/shared/schemas/project";
import { requireOwnedProject } from "./index";

export const PROJECT_DATA_UPLOAD_TTL_SECONDS = 300;

const presignSchema = z.object({ baseRevision: z.number().int().min(0) });

function revisionConflict(currentRevision: number) {
  return conflict("Project was saved from another tab", {
    code: "REVISION_CONFLICT",
    currentRevision,
  });
}

async function discard(key: string) {
  try {
    await deleteObjects([key]);
  } catch (err) {
    console.error(`Failed to delete project data ${key}:`, err);
  }
}

export async function projectDataUrl(project: Pick<Project, "dataKey">) {
  return project.dataKey ? presignGet(project.dataKey) : null;
}

export async function presignProjectData(userId: string, projectId: string, input: unknown) {
  const { baseRevision } = presignSchema.parse(input);
  const project = await requireOwnedProject(userId, projectId);
  if (project.dataRevision !== baseRevision) throw revisionConflict(project.dataRevision);

  const key = projectDataKey(userId, project.id, baseRevision + 1, randomBytes(12).toString("hex"));
  const url = await presignPut(key, {
    contentType: "application/json",
    expiresIn: PROJECT_DATA_UPLOAD_TTL_SECONDS,
  });
  return { url, r2Key: key, expiresIn: PROJECT_DATA_UPLOAD_TTL_SECONDS };
}

export async function completeProjectData(
  userId: string,
  projectId: string,
  input: ProjectDataComplete,
) {
  const { r2Key, baseRevision, schemaVersion, durationMs, clipCount } =
    projectDataCompleteSchema.parse(input);
  const project = await requireOwnedProject(userId, projectId);

  if (projectDataRevision(userId, project.id, r2Key) !== baseRevision + 1) {
    throw badRequest("Invalid project data key", { code: "INVALID_DATA_KEY" });
  }
  if (r2Key === project.dataKey) throw revisionConflict(project.dataRevision);

  const head = await headObject(r2Key);
  if (!head) {
    throw unprocessable("Project data was not uploaded", { code: "DATA_NOT_UPLOADED" });
  }
  if (head.size > MAX_PROJECT_DATA_BYTES) {
    await discard(r2Key);
    throw payloadTooLarge("Project data is too large", {
      code: "PROJECT_DATA_TOO_LARGE",
      maxBytes: MAX_PROJECT_DATA_BYTES,
      size: head.size,
    });
  }
  if (project.dataRevision !== baseRevision) {
    await discard(r2Key);
    throw revisionConflict(project.dataRevision);
  }

  const delta = head.size - project.dataSizeBytes;
  const committed = await prisma.$transaction(async (tx) => {
    const { count } = await tx.project.updateMany({
      where: { id: project.id, dataRevision: baseRevision, deletedAt: null },
      data: {
        dataKey: r2Key,
        dataRevision: baseRevision + 1,
        dataSizeBytes: head.size,
        sizeBytes: { increment: delta },
        schemaVersion,
        durationMs,
        clipCount,
      },
    });
    if (count === 0) return false;
    await tx.user.update({
      where: { id: userId },
      data: { storageUsedBytes: { increment: delta } },
    });
    return true;
  });

  if (!committed) {
    await discard(r2Key);
    const current = await requireOwnedProject(userId, project.id);
    throw revisionConflict(current.dataRevision);
  }
  if (project.dataKey) await discard(project.dataKey);
  return requireOwnedProject(userId, project.id);
}
