import "server-only";
import type { Db } from "@/server/db";
import type { Prisma } from "@/server/generated/prisma/client";
import { deletePrefix, projectPrefix } from "@/server/storage";

export async function markProjectsDeleted(
  tx: Db,
  ownerId: string,
  where: Prisma.ProjectWhereInput,
) {
  const deleted = await tx.project.updateManyAndReturn({
    where: { ...where, ownerId, deletedAt: null },
    data: { deletedAt: new Date() },
    select: { id: true, sizeBytes: true },
  });
  const freed = deleted.reduce((sum, project) => sum + project.sizeBytes, 0n);
  if (freed !== 0n) {
    await tx.user.update({
      where: { id: ownerId },
      data: { storageUsedBytes: { decrement: freed } },
    });
  }
  return deleted.map((project) => project.id);
}

export async function deleteProjectFiles(ownerId: string, projectIds: string[]) {
  for (const projectId of projectIds) {
    try {
      await deletePrefix(projectPrefix(ownerId, projectId));
    } catch (err) {
      console.error(`Failed to delete files of project ${projectId}:`, err);
    }
  }
}
