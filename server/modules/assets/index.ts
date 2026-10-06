import "server-only";
import { prisma } from "@/server/db";
import { requireOwnedProject } from "@/server/modules/projects";
import { DERIVED_MEDIA_CACHE_CONTROL, presignGet } from "@/server/storage";
import { toEditorAssetDTO } from "./editor-dto";

export const ASSET_LINK_TTL_SECONDS = 3600;

const signedMediaUrl = (key: string) =>
  presignGet(key, {
    cacheControl: DERIVED_MEDIA_CACHE_CONTROL,
    expiresIn: ASSET_LINK_TTL_SECONDS,
  });

export async function listProjectAssets(userId: string, projectId: string) {
  const project = await requireOwnedProject(userId, projectId);
  const assets = await prisma.asset.findMany({
    where: { projectId: project.id, deletedAt: null, status: "READY" },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return Promise.all(
    assets.map(async (asset) => ({
      ...toEditorAssetDTO(asset),
      sourceUrl: await signedMediaUrl(asset.sourceKey),
    })),
  );
}
