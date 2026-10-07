import "server-only";
import { prisma } from "@/server/db";
import { badRequest, notFound } from "@/server/http/errors";
import { deleteProjectFiles, markProjectsDeleted } from "@/server/modules/projects/removal";
import { folderNameSchema, MAX_FOLDER_DEPTH } from "@/shared/schemas/folder";

export type FolderNode = {
  id: string;
  name: string;
  parentId: string | null;
  projectCount: number;
  sizeBytes: number;
};

export async function requireOwnedFolder(userId: string, folderId: string) {
  const folder = await prisma.folder.findFirst({ where: { id: folderId, ownerId: userId } });
  if (!folder) throw notFound("Folder");
  return folder;
}

export async function listFolders(userId: string): Promise<FolderNode[]> {
  const [folders, counts] = await Promise.all([
    prisma.folder.findMany({
      where: { ownerId: userId },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, parentId: true },
    }),
    prisma.project.groupBy({
      by: ["folderId"],
      where: { ownerId: userId, deletedAt: null, folderId: { not: null } },
      _count: { _all: true },
      _sum: { sizeBytes: true },
    }),
  ]);
  const statsOf = new Map(counts.map((row) => [row.folderId, row]));
  return folders.map((folder) => {
    const stats = statsOf.get(folder.id);
    return {
      ...folder,
      projectCount: stats?._count._all ?? 0,
      sizeBytes: Number(stats?._sum.sizeBytes ?? 0),
    };
  });
}

async function folderParents(userId: string) {
  const folders = await prisma.folder.findMany({
    where: { ownerId: userId },
    select: { id: true, parentId: true },
  });
  return new Map(folders.map((folder) => [folder.id, folder.parentId]));
}

function depthOf(parents: Map<string, string | null>, folderId: string) {
  let depth = 1;
  for (let id = parents.get(folderId); id; id = parents.get(id)) depth++;
  return depth;
}

function subtreeOf(parents: Map<string, string | null>, folderId: string) {
  const ids = [folderId];
  for (let i = 0; i < ids.length; i++) {
    for (const [id, parentId] of parents) if (parentId === ids[i]) ids.push(id);
  }
  return ids;
}

export async function createFolder(userId: string, name: string, parentId: string | null = null) {
  if (parentId) {
    await requireOwnedFolder(userId, parentId);
    if (depthOf(await folderParents(userId), parentId) >= MAX_FOLDER_DEPTH) {
      throw badRequest(`Folders can be nested at most ${MAX_FOLDER_DEPTH} levels deep`);
    }
  }
  return prisma.folder.create({
    data: { ownerId: userId, name: folderNameSchema.parse(name), parentId },
  });
}

export async function renameFolder(userId: string, folderId: string, name: string) {
  const folder = await requireOwnedFolder(userId, folderId);
  return prisma.folder.update({
    where: { id: folder.id },
    data: { name: folderNameSchema.parse(name) },
  });
}

export async function deleteFolder(userId: string, folderId: string) {
  const folder = await requireOwnedFolder(userId, folderId);
  const ids = subtreeOf(await folderParents(userId), folder.id);
  const deleted = await prisma.$transaction(async (tx) => {
    const projectIds = await markProjectsDeleted(tx, userId, { folderId: { in: ids } });
    await tx.folder.delete({ where: { id: folder.id } });
    return projectIds;
  });
  await deleteProjectFiles(userId, deleted);
}
