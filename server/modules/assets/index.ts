import "server-only";
import { prisma } from "@/server/db";
import { notFound } from "@/server/http/errors";
import { requireOwnedProject } from "@/server/modules/projects";
import { DERIVED_MEDIA_CACHE_CONTROL, deleteObjects, presignGet } from "@/server/storage";
import { assetTagsSchema } from "@/shared/schemas/asset";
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

export async function deleteProjectAsset(userId: string, projectId: string, assetId: string) {
  const project = await requireOwnedProject(userId, projectId);
  const asset = await prisma.asset.findFirst({
    where: { id: assetId, projectId: project.id, deletedAt: null, status: "READY" },
  });
  if (!asset) throw notFound("Asset");

  const deleted = await prisma.$transaction(async (tx) => {
    const { count } = await tx.asset.updateMany({
      where: { id: asset.id, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    if (count === 0) return false;
    await tx.project.update({
      where: { id: project.id },
      data: { sizeBytes: { decrement: asset.sizeBytes } },
    });
    await tx.user.update({
      where: { id: asset.ownerId },
      data: { storageUsedBytes: { decrement: asset.sizeBytes } },
    });
    return true;
  });
  if (!deleted) throw notFound("Asset");

  try {
    await deleteObjects([asset.sourceKey]);
  } catch (err) {
    console.error(`Failed to delete files of asset ${asset.id}:`, err);
  }
}

export async function setAssetTags(
  userId: string,
  projectId: string,
  assetId: string,
  input: unknown,
) {
  const { tags } = assetTagsSchema.parse(input);
  const project = await requireOwnedProject(userId, projectId);
  const { count } = await prisma.asset.updateMany({
    where: { id: assetId, projectId: project.id, deletedAt: null, status: "READY" },
    data: { tags },
  });
  if (count === 0) throw notFound("Asset");
  return { id: assetId, tags };
}
