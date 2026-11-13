import "server-only";
import { prisma } from "@/server/db";
import type { Prisma } from "@/server/generated/prisma/client";
import { notFound } from "@/server/http/errors";
import { assertCanCreate, getAccess } from "@/server/modules/access";
import { requireOwnedFolder } from "@/server/modules/folders";
import { deleteProjectFiles, markProjectsDeleted } from "./removal";
import { folderNameSchema } from "@/shared/schemas/folder";
import {
  projectMetadataSchema,
  projectNameSchema,
  type ProjectMetadata,
} from "@/shared/schemas/project";

const firstPoster = {
  where: { kind: "VIDEO", status: "READY", deletedAt: null, posterKey: { not: null } },
  orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  take: 1,
  select: { posterKey: true },
} satisfies Prisma.Project$assetsArgs;

function withCover<T extends { thumbKey: string | null; assets: { posterKey: string | null }[] }>({
  assets,
  ...project
}: T) {
  return { ...project, coverKey: project.thumbKey ?? assets[0]?.posterKey ?? null };
}

export async function listProjects(userId: string, folderId?: string) {
  const projects = await prisma.project.findMany({
    where: { ownerId: userId, deletedAt: null, ...(folderId && { folderId }) },
    orderBy: { updatedAt: "desc" },
    include: { assets: firstPoster },
  });
  return projects.map(withCover);
}

export const ALL_PROJECTS_LIMIT = 200;

export async function listAllProjects(query = "") {
  const text = query.trim();
  const projects = await prisma.project.findMany({
    where: {
      deletedAt: null,
      ...(text && {
        OR: [
          { name: { contains: text, mode: "insensitive" } },
          { owner: { email: { contains: text, mode: "insensitive" } } },
        ],
      }),
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: ALL_PROJECTS_LIMIT,
    include: { assets: firstPoster, owner: { select: { email: true } } },
  });
  return projects.map(({ owner, ...project }) => ({
    ...withCover(project),
    ownerEmail: owner.email,
  }));
}

export async function countProjects(userId: string) {
  return prisma.project.count({ where: { ownerId: userId, deletedAt: null } });
}

export async function requireOwnedProject(userId: string, projectId: string) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, ownerId: userId, deletedAt: null },
  });
  if (!project) throw notFound("Project");
  return project;
}

async function requireOwnedProjects(userId: string, projectIds: string[]) {
  const ids = [...new Set(projectIds)];
  const owned = await prisma.project.count({
    where: { id: { in: ids }, ownerId: userId, deletedAt: null },
  });
  if (owned !== ids.length) throw notFound("Project");
  return ids;
}

export async function createProject(userId: string, name = "", folderId: string | null = null) {
  assertCanCreate(await getAccess(userId));
  if (folderId) await requireOwnedFolder(userId, folderId);
  return prisma.project.create({
    data: { ownerId: userId, name: projectNameSchema.parse(name), folderId },
  });
}

export async function renameProject(userId: string, projectId: string, name: string) {
  const project = await requireOwnedProject(userId, projectId);
  return prisma.project.update({
    where: { id: project.id },
    data: { name: projectNameSchema.parse(name) },
  });
}

export async function listRecentProjects(userId: string) {
  return prisma.project.findMany({
    where: { ownerId: userId, deletedAt: null },
    orderBy: [{ lastOpenedAt: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }],
  });
}

export async function openProject(userId: string, projectId: string) {
  const project = await requireOwnedProject(userId, projectId);
  return prisma.project.update({
    where: { id: project.id },
    data: { lastOpenedAt: new Date(), updatedAt: project.updatedAt },
  });
}

export async function updateProjectMetadata(
  userId: string,
  projectId: string,
  metadata: ProjectMetadata,
) {
  const project = await requireOwnedProject(userId, projectId);
  const { name, durationMs } = projectMetadataSchema.parse(metadata);
  if (name === undefined && durationMs === undefined) return project;
  return prisma.project.update({ where: { id: project.id }, data: { name, durationMs } });
}

export async function deleteProject(userId: string, projectId: string) {
  await deleteProjects(userId, [projectId]);
}

export async function deleteProjects(userId: string, projectIds: string[]) {
  const ids = await requireOwnedProjects(userId, projectIds);
  const deleted = await prisma.$transaction((tx) =>
    markProjectsDeleted(tx, userId, { id: { in: ids } }),
  );
  await deleteProjectFiles(userId, deleted);
}

export async function moveProjects(userId: string, projectIds: string[], folderId: string | null) {
  if (folderId) await requireOwnedFolder(userId, folderId);
  const ids = await requireOwnedProjects(userId, projectIds);
  await prisma.project.updateMany({ where: { id: { in: ids } }, data: { folderId } });
}

export async function moveProjectsToNewFolder(userId: string, projectIds: string[], name: string) {
  const ids = await requireOwnedProjects(userId, projectIds);
  return prisma.$transaction(async (tx) => {
    const folder = await tx.folder.create({
      data: { ownerId: userId, name: folderNameSchema.parse(name) },
    });
    await tx.project.updateMany({ where: { id: { in: ids } }, data: { folderId: folder.id } });
    return folder;
  });
}
