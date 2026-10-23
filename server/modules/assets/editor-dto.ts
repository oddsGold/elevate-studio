import type { Asset } from "@/server/generated/prisma/client";

export type EditorAssetKind = "video" | "audio" | "image";

export type EditorAssetDTO = {
  id: string;
  projectId: string;
  ownerId: string;
  filename: string;
  mimeType: string;
  fileSize: number;
  r2Key: string;
  kind: EditorAssetKind;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  sourceFps: number | null;
  proxyR2Key: string | null;
  proxyHighR2Key: string | null;
  proxyMediumR2Key: string | null;
  proxyLowR2Key: string | null;
  microProxyR2Key: null;
  audioProxyR2Key: string | null;
  thumbR2Key: string | null;
  waveformR2Key: string | null;
  tags: string[];
  createdAt: string;
};

export function toEditorAssetDTO(asset: Asset): EditorAssetDTO {
  return {
    id: asset.id,
    projectId: asset.projectId,
    ownerId: asset.ownerId,
    filename: asset.originalName,
    mimeType: asset.mimeType,
    fileSize: Number(asset.sizeBytes),
    r2Key: asset.sourceKey,
    kind: asset.kind.toLowerCase() as EditorAssetKind,
    durationMs: asset.durationMs,
    width: asset.width,
    height: asset.height,
    sourceFps: null,
    proxyR2Key: asset.proxyHighKey ?? asset.proxyMediumKey ?? asset.proxyLowKey ?? asset.proxyKey,
    proxyHighR2Key: asset.proxyHighKey,
    proxyMediumR2Key: asset.proxyMediumKey,
    proxyLowR2Key: asset.proxyLowKey,
    microProxyR2Key: null,
    audioProxyR2Key: asset.audioProxyKey,
    thumbR2Key: asset.thumbKey,
    waveformR2Key: asset.waveformKey,
    tags: asset.tags,
    createdAt: asset.createdAt.toISOString(),
  };
}
