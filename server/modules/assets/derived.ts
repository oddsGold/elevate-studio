import "server-only";
import { prisma } from "@/server/db";
import {
  badRequest,
  conflict,
  notFound,
  payloadTooLarge,
  unprocessable,
} from "@/server/http/errors";
import { runpodConfigured } from "@/server/modules/processing/runpod";
import { requireOwnedProject } from "@/server/modules/projects";
import { assetDerivedKey, deleteObjects, headObject, presignPut } from "@/server/storage";
import type { Asset } from "@/server/generated/prisma/client";
import {
  derivedCompleteSchema,
  derivedPresignSchema,
  DERIVED_KINDS,
  type DerivedKind,
} from "@/shared/schemas/asset";

export const DERIVED_UPLOAD_TTL_SECONDS = 3600;
const SAVE_ATTEMPTS = 3;

const DERIVED_FIELDS = [
  "proxyKey",
  "proxyHighKey",
  "proxyMediumKey",
  "proxyLowKey",
  "audioProxyKey",
  "thumbKey",
  "posterKey",
  "waveformKey",
] as const;
export type DerivedField = (typeof DERIVED_FIELDS)[number];

const DERIVED_FILES: Record<DerivedKind, { name: string; mimeType: string; field: DerivedField }> =
  {
    proxy: { name: "proxy.mp4", mimeType: "video/mp4", field: "proxyKey" },
    audio: { name: "audio.m4a", mimeType: "audio/mp4", field: "audioProxyKey" },
  };

export const PROCESSED_FILES = {
  thumbnail: { name: "thumb.jpg", mimeType: "image/jpeg", field: "thumbKey" },
  poster: { name: "poster.jpg", mimeType: "image/jpeg", field: "posterKey" },
  waveform: { name: "waveform.pek", mimeType: "application/octet-stream", field: "waveformKey" },
} as const satisfies Record<string, { name: string; mimeType: string; field: DerivedField }>;

export const PROXY_FILES = {
  high: { name: "proxy-high.mp4", mimeType: "video/mp4", field: "proxyHighKey" },
  medium: { name: "proxy-medium.mp4", mimeType: "video/mp4", field: "proxyMediumKey" },
  low: { name: "proxy-low.mp4", mimeType: "video/mp4", field: "proxyLowKey" },
  audio: { name: "audio.m4a", mimeType: "audio/mp4", field: "audioProxyKey" },
} as const satisfies Record<string, { name: string; mimeType: string; field: DerivedField }>;

export type ProxyFile = keyof typeof PROXY_FILES;

export const PROXY_RANGE_LEVELS = ["high", "medium", "low"] as const;
export type ProxyRangeLevel = (typeof PROXY_RANGE_LEVELS)[number];

export const PROXY_RANGE_FIELDS = {
  high: "highKey",
  medium: "mediumKey",
  low: "lowKey",
} as const satisfies Record<ProxyRangeLevel, string>;

export const proxyRangeKey = (
  asset: Pick<Asset, "id" | "projectId" | "ownerId">,
  rangeId: string,
  level: ProxyRangeLevel,
) =>
  assetDerivedKey(asset.ownerId, asset.projectId, asset.id, `proxy-range-${rangeId}-${level}.mp4`);

export const proxyRangeKeys = (
  asset: Pick<Asset, "id" | "projectId" | "ownerId">,
  rangeId: string,
) => PROXY_RANGE_LEVELS.map((level) => proxyRangeKey(asset, rangeId, level));

const derivedKeysOf = (asset: Pick<Asset, DerivedField>) =>
  DERIVED_FIELDS.map((field) => asset[field]).filter((key): key is string => !!key);

const derivedKey = (asset: Asset, kind: DerivedKind) =>
  assetDerivedKey(asset.ownerId, asset.projectId, asset.id, DERIVED_FILES[kind].name);

export const assetFileKeys = (asset: Asset, rangeIds: string[] = []) => [
  asset.sourceKey,
  ...derivedKeysOf(asset),
  ...DERIVED_KINDS.map((kind) => derivedKey(asset, kind)),
  ...[...Object.values(PROCESSED_FILES), ...Object.values(PROXY_FILES)].map(({ name }) =>
    assetDerivedKey(asset.ownerId, asset.projectId, asset.id, name),
  ),
  ...rangeIds.flatMap((rangeId) => proxyRangeKeys(asset, rangeId)),
];

async function discard(key: string) {
  try {
    await deleteObjects([key]);
  } catch (err) {
    console.error(`Failed to delete derived file ${key}:`, err);
  }
}

async function requireReadyVideo(userId: string, projectId: string, assetId: string) {
  const project = await requireOwnedProject(userId, projectId);
  const asset = await prisma.asset.findFirst({
    where: { id: assetId, projectId: project.id, deletedAt: null, status: "READY" },
  });
  if (!asset) throw notFound("Asset");
  if (asset.kind !== "VIDEO") {
    throw badRequest("Only video files have proxies", { code: "NOT_A_VIDEO" });
  }
  return asset;
}

function refuseWhenServerMakesProxies() {
  if (runpodConfigured()) {
    throw conflict("Proxies are made on the server", { code: "PROXIES_ON_SERVER" });
  }
}

export async function storedSize(keys: string[]) {
  const heads = await Promise.all(keys.map((key) => headObject(key)));
  return heads.reduce((sum, head) => sum + BigInt(head?.size ?? 0), 0n);
}

async function proxyRangesSize(assetId: string) {
  const { _sum } = await prisma.assetProxyRange.aggregate({
    where: { assetId, deletedAt: null },
    _sum: { sizeBytes: true },
  });
  return _sum.sizeBytes ?? 0n;
}

type MediaFields = Partial<Pick<Asset, "durationMs" | "width" | "height">>;

export function saveDerivedKey(asset: Asset, field: DerivedField, key: string | null) {
  return saveDerivedKeys(asset, { [field]: key });
}

export async function saveDerivedKeys(
  asset: Asset,
  keys: Partial<Record<DerivedField, string | null>>,
  media: MediaFields = {},
) {
  let current: Asset | null = asset;
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      current = await prisma.asset.findFirst({ where: { id: asset.id, deletedAt: null } });
    }
    if (!current) return null;

    const before = current;
    const total =
      (await storedSize(derivedKeysOf({ ...before, ...keys }))) +
      (await proxyRangesSize(before.id));
    const delta = total - before.derivedSizeBytes;
    const saved = await prisma.$transaction(async (tx) => {
      const { count } = await tx.asset.updateMany({
        where: {
          id: before.id,
          deletedAt: null,
          derivedSizeBytes: before.derivedSizeBytes,
          ...Object.fromEntries(DERIVED_FIELDS.map((f) => [f, before[f]])),
        },
        data: { ...keys, ...media, derivedSizeBytes: total },
      });
      if (count === 0) return false;
      if (delta !== 0n) {
        await tx.project.update({
          where: { id: before.projectId },
          data: { sizeBytes: { increment: delta } },
        });
        await tx.user.update({
          where: { id: before.ownerId },
          data: { storageUsedBytes: { increment: delta } },
        });
      }
      return true;
    });
    if (saved) return prisma.asset.findUniqueOrThrow({ where: { id: before.id } });
  }
  throw conflict("File was changed at the same time, try again", { code: "ASSET_CHANGED" });
}

class AssetGone extends Error {}

export async function saveProxyRange(
  asset: Asset,
  rangeId: string,
  keys: Record<ProxyRangeLevel, string | null>,
) {
  const sizeBytes = await storedSize(Object.values(keys).filter((key): key is string => !!key));
  try {
    return await prisma.$transaction(async (tx) => {
      const range = await tx.assetProxyRange.updateMany({
        where: {
          id: rangeId,
          assetId: asset.id,
          deletedAt: null,
          highKey: null,
          mediumKey: null,
          lowKey: null,
        },
        data: { highKey: keys.high, mediumKey: keys.medium, lowKey: keys.low, sizeBytes },
      });
      if (range.count === 0) {
        return (await tx.assetProxyRange.count({ where: { id: rangeId, deletedAt: null } })) > 0;
      }
      const owner = await tx.asset.updateMany({
        where: { id: asset.id, deletedAt: null },
        data: { derivedSizeBytes: { increment: sizeBytes } },
      });
      if (owner.count === 0) throw new AssetGone();
      if (sizeBytes !== 0n) {
        await tx.project.update({
          where: { id: asset.projectId },
          data: { sizeBytes: { increment: sizeBytes } },
        });
        await tx.user.update({
          where: { id: asset.ownerId },
          data: { storageUsedBytes: { increment: sizeBytes } },
        });
      }
      return true;
    });
  } catch (err) {
    if (err instanceof AssetGone) return false;
    throw err;
  }
}

export async function presignDerived(
  userId: string,
  projectId: string,
  assetId: string,
  input: unknown,
) {
  const { kind, mimeType } = derivedPresignSchema.parse(input);
  refuseWhenServerMakesProxies();
  const asset = await requireReadyVideo(userId, projectId, assetId);
  const file = DERIVED_FILES[kind];
  if (mimeType !== file.mimeType) {
    throw badRequest("Unsupported type for this file", {
      code: "INVALID_DERIVED_TYPE",
      expected: file.mimeType,
    });
  }
  const r2Key = derivedKey(asset, kind);
  const url = await presignPut(r2Key, {
    contentType: file.mimeType,
    expiresIn: DERIVED_UPLOAD_TTL_SECONDS,
  });
  return { url, r2Key };
}

export async function completeDerived(
  userId: string,
  projectId: string,
  assetId: string,
  input: unknown,
) {
  const { kind, r2Key } = derivedCompleteSchema.parse(input);
  refuseWhenServerMakesProxies();
  const asset = await requireReadyVideo(userId, projectId, assetId);
  const { field } = DERIVED_FILES[kind];
  if (r2Key !== derivedKey(asset, kind)) {
    throw badRequest("Invalid derived file key", { code: "INVALID_DERIVED_KEY" });
  }

  const head = await headObject(r2Key);
  if (!head) {
    throw unprocessable("Derived file was not uploaded", { code: "DERIVED_NOT_UPLOADED" });
  }
  if (BigInt(head.size) > asset.sizeBytes) {
    await discard(r2Key);
    if (asset[field]) await saveDerivedKey(asset, field, null);
    throw payloadTooLarge("Derived file is larger than the original", {
      code: "DERIVED_TOO_LARGE",
      maxBytes: Number(asset.sizeBytes),
      size: head.size,
    });
  }

  const saved = await saveDerivedKey(asset, field, r2Key);
  if (!saved) {
    await discard(r2Key);
    throw notFound("Asset");
  }
  return saved;
}
