"use server";

import { z } from "zod";
import { createFolder, deleteFolder, renameFolder } from "@/server/modules/folders";
import { runAction } from "./run";

const id = z.string().min(1);

export async function createFolderAction(name: string, parentId: string | null) {
  return runAction(
    async (userId) =>
      (await createFolder(userId, z.string().parse(name), id.nullable().parse(parentId))).id,
  );
}

export async function renameFolderAction(folderId: string, name: string) {
  return runAction(async (userId) => {
    await renameFolder(userId, id.parse(folderId), z.string().parse(name));
    return null;
  });
}

export async function deleteFolderAction(folderId: string) {
  return runAction(async (userId) => {
    await deleteFolder(userId, id.parse(folderId));
    return null;
  });
}
