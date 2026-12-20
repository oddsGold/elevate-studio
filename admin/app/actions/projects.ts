"use server";

import { deleteAdminAsset, deleteAdminProject } from "@/server/modules/admin-projects";
import { deleteAssetFiles } from "@/server/modules/assets";
import { deleteProjectFiles } from "@/server/modules/projects/removal";
import { formatBytes } from "@/shared/lib/format";
import { runAdminAction } from "@admin/server/actions";

function projectName(name: string) {
  return name || "Untitled";
}

export async function deleteProjectAction(projectId: string, reason: string) {
  const result = await runAdminAction(
    { access: "projects.delete", action: "project.delete", reason },
    async ({ db }) => {
      const project = await deleteAdminProject(db, projectId);
      return {
        data: { ownerId: project.ownerId },
        target: { type: "user", id: project.ownerId, label: project.ownerEmail },
        details: {
          project: projectName(project.name),
          projectId: project.id,
          files: project.files,
          freed: formatBytes(Number(project.freedBytes)),
        },
      };
    },
  );
  if (result.ok) await deleteProjectFiles(result.data.ownerId, [projectId]);
  return result;
}

export async function deleteFileAction(projectId: string, assetId: string, reason: string) {
  const result = await runAdminAction(
    { access: "projects.delete", action: "project.deleteFile", reason },
    async ({ db }) => {
      const deleted = await deleteAdminAsset(db, projectId, assetId);
      return {
        data: deleted.asset,
        target: { type: "user", id: deleted.ownerId, label: deleted.ownerEmail },
        details: {
          project: projectName(deleted.project.name),
          projectId: deleted.project.id,
          file: deleted.asset.originalName,
          freed: formatBytes(Number(deleted.freedBytes)),
        },
      };
    },
  );
  if (!result.ok) return result;
  await deleteAssetFiles(result.data);
  return { ok: true as const, data: null };
}
