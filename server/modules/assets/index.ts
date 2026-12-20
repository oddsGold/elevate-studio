import "server-only";
import { prisma, type Db } from "@/server/db";
import type { Asset } from "@/server/generated/prisma/client";
import { notFound } from "@/server/http/errors";
import { assetsProcessing, proxyRangeStatus } from "@/server/modules/processing";
import { requireOwnedProject } from "@/server/modules/projects";
import { DERIVED_MEDIA_CACHE_CONTROL, deleteObjects, presignGet } from "@/server/storage";
import { assetTagsSchema } from "@/shared/schemas/asset";
import { assetFileKeys } from "./derived";
import { toEditorAssetDTO } from "./editor-dto";

export { completeDerived, presignDerived } from "./derived";

export const ASSET_LINK_TTL_SECONDS = 3600;
export const ASSET_LINK_WINDOW_SECONDS = 1800;

export function assetLinkSignedAt(now = Date.now()) {
  const windowMs = ASSET_LINK_WINDOW_SECONDS * 1000;
  return new Date(Math.floor(now / windowMs) * windowMs);
}

const signedMediaUrl = (key: string, signedAt: Date) =>
  presignGet(key, {
    cacheControl: DERIVED_MEDIA_CACHE_CONTROL,
    expiresIn: ASSET_LINK_TTL_SECONDS + ASSET_LINK_WINDOW_SECONDS,
    signedAt,
  });

export function signAssetLink(key: string) {
  return signedMediaUrl(key, assetLinkSignedAt());
}

export async function listProjectAssets(userId: string, projectId: string) {
  const project = await requireOwnedProject(userId, projectId);
  const assets = await prisma.asset.findMany({
    where: { projectId: project.id, deletedAt: null, status: "READY" },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const signedAt = assetLinkSignedAt();
  const sign = (key: string) => signedMediaUrl(key, signedAt);
  const processing = await assetsProcessing(assets);
  const ranges = await prisma.assetProxyRange.findMany({
    where: { assetId: { in: assets.map((asset) => asset.id) }, deletedAt: null },
    orderBy: [{ startMs: "asc" }, { id: "asc" }],
    include: { job: { select: { status: true } } },
  });
  const signRange = async (range: (typeof ranges)[number]) => ({
    id: range.id,
    startMs: range.startMs,
    endMs: range.endMs,
    status: proxyRangeStatus(range),
    ...(range.highKey ? { highUrl: await sign(range.highKey) } : {}),
    ...(range.mediumKey ? { mediumUrl: await sign(range.mediumKey) } : {}),
    ...(range.lowKey ? { lowUrl: await sign(range.lowKey) } : {}),
  });
  return Promise.all(
    assets.map(async (asset) => {
      const dto = toEditorAssetDTO(asset);
      return {
        ...dto,
        processing: processing.get(asset.id)!,
        sourceUrl: await sign(asset.sourceKey),
        ...(dto.proxyR2Key ? { proxyUrl: await sign(dto.proxyR2Key) } : {}),
        ...(asset.proxyHighKey ? { proxyHighUrl: await sign(asset.proxyHighKey) } : {}),
        ...(asset.proxyMediumKey ? { proxyMediumUrl: await sign(asset.proxyMediumKey) } : {}),
        ...(asset.proxyLowKey ? { proxyLowUrl: await sign(asset.proxyLowKey) } : {}),
        ...(asset.audioProxyKey ? { audioProxyUrl: await sign(asset.audioProxyKey) } : {}),
        ...(asset.thumbKey ? { thumbUrl: await sign(asset.thumbKey) } : {}),
        ...(asset.waveformKey ? { waveformUrl: await sign(asset.waveformKey) } : {}),
        proxyRanges: await Promise.all(
          ranges.filter((range) => range.assetId === asset.id).map(signRange),
        ),
      };
    }),
  );
}

export async function deleteProjectAsset(userId: string, projectId: string, assetId: string) {
  const project = await requireOwnedProject(userId, projectId);
  const asset = await prisma.asset.findFirst({
    where: { id: assetId, projectId: project.id, deletedAt: null, status: "READY" },
  });
  if (!asset) throw notFound("Asset");

  const deleted = await prisma.$transaction((tx) => markAssetDeleted(tx, asset.id));
  if (!deleted) throw notFound("Asset");
  await deleteAssetFiles(deleted);
}

export async function markAssetDeleted(db: Db, assetId: string) {
  const { count } = await db.asset.updateMany({
    where: { id: assetId, deletedAt: null },
    data: { deletedAt: new Date() },
  });
  if (count === 0) return null;
  const current = await db.asset.findUniqueOrThrow({ where: { id: assetId } });
  const freed = current.sizeBytes + current.derivedSizeBytes;
  await db.project.update({
    where: { id: current.projectId },
    data: { sizeBytes: { decrement: freed } },
  });
  await db.user.update({
    where: { id: current.ownerId },
    data: { storageUsedBytes: { decrement: freed } },
  });
  return current;
}

export async function deleteAssetFiles(asset: Asset) {
  try {
    const ranges = await prisma.assetProxyRange.findMany({
      where: { assetId: asset.id },
      select: { id: true },
    });
    await deleteObjects(
      assetFileKeys(
        asset,
        ranges.map((range) => range.id),
      ),
    );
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
