import "server-only";
import { prisma } from "@/server/db";
import { notFound } from "@/server/http/errors";
import { assertCanCreate, getAccess } from "@/server/modules/access";
import { projectNameSchema } from "@/shared/schemas/project";

export async function listProjects(userId: string) {
  return prisma.project.findMany({
    where: { ownerId: userId, deletedAt: null },
    orderBy: { updatedAt: "desc" },
  });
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

export async function createProject(userId: string, name = "") {
  assertCanCreate(await getAccess(userId));
  return prisma.project.create({
    data: { ownerId: userId, name: projectNameSchema.parse(name) },
  });
}

export async function renameProject(userId: string, projectId: string, name: string) {
  const project = await requireOwnedProject(userId, projectId);
  return prisma.project.update({
    where: { id: project.id },
    data: { name: projectNameSchema.parse(name) },
  });
}

export async function deleteProject(userId: string, projectId: string) {
  const project = await requireOwnedProject(userId, projectId);
  await prisma.project.update({
    where: { id: project.id },
    data: { deletedAt: new Date() },
  });
}
