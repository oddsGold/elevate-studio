import "server-only";
import { prisma } from "@/server/db";
import { notFound } from "@/server/http/errors";
import { folderNameSchema } from "@/shared/schemas/folder";

export type FolderNode = {
  id: string;
  name: string;
  parentId: string | null;
  projectCount: number;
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
    }),
  ]);
  const countOf = new Map(counts.map((row) => [row.folderId, row._count._all]));
  return folders.map((folder) => ({ ...folder, projectCount: countOf.get(folder.id) ?? 0 }));
}

export async function createFolder(userId: string, name: string, parentId: string | null = null) {
  if (parentId) await requireOwnedFolder(userId, parentId);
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
  await prisma.folder.delete({ where: { id: folder.id } });
}
