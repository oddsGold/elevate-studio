"use server";

import { z } from "zod";
import {
  createProject,
  deleteProjects,
  moveProjects,
  moveProjectsToNewFolder,
  renameProject,
} from "@/server/modules/projects";
import { actingUserId, projectsByActingUser } from "@/server/viewer";
import { runAction, runViewerAction } from "./run";

const id = z.string().min(1);
const ids = z.array(id).min(1).max(500);
const optionalId = id.nullable();

export async function createProjectAction(folderId: string | null = null) {
  return runAction(
    async (userId) => (await createProject(userId, "", optionalId.parse(folderId))).id,
  );
}

export async function renameProjectAction(projectId: string, name: string) {
  return runViewerAction(async (viewer) => {
    const project = id.parse(projectId);
    await renameProject(await actingUserId(viewer, project), project, z.string().parse(name));
    return null;
  });
}

export async function deleteProjectsAction(projectIds: string[]) {
  return runViewerAction(async (viewer) => {
    const byOwner = await projectsByActingUser(viewer, ids.parse(projectIds));
    for (const [userId, owned] of byOwner) await deleteProjects(userId, owned);
    return null;
  });
}

export async function moveProjectsAction(projectIds: string[], folderId: string | null) {
  return runAction(async (userId) => {
    await moveProjects(userId, ids.parse(projectIds), optionalId.parse(folderId));
    return null;
  });
}

export async function moveProjectsToNewFolderAction(projectIds: string[], name: string) {
  return runAction(
    async (userId) =>
      (await moveProjectsToNewFolder(userId, ids.parse(projectIds), z.string().parse(name))).id,
  );
}
