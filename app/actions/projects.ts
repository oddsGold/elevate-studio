"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { actionErrorMessage } from "@/server/http/action-error";
import { unauthorized } from "@/server/http/errors";
import { createProject, deleteProject, renameProject } from "@/server/modules/projects";
import { getSession } from "@/server/session";

export type ActionResult<T = null> = { ok: true; data: T } | { ok: false; error: string };

const projectId = z.string().min(1);

async function run<T>(task: (userId: string) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const session = await getSession();
    if (!session) throw unauthorized();
    const data = await task(session.user.id);
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: actionErrorMessage(err) };
  }
}

export async function createProjectAction() {
  return run(async (userId) => (await createProject(userId)).id);
}

export async function renameProjectAction(id: string, name: string) {
  return run(async (userId) => {
    await renameProject(userId, projectId.parse(id), z.string().parse(name));
    return null;
  });
}

export async function deleteProjectAction(id: string) {
  return run(async (userId) => {
    await deleteProject(userId, projectId.parse(id));
    return null;
  });
}
