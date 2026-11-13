import "server-only";
import { prisma } from "@/server/db";
import type { Asset, ProcessingJobStatus } from "@/server/generated/prisma/client";
import { badRequest, conflict, notFound } from "@/server/http/errors";
import { proxyRangeKeys } from "@/server/modules/assets/derived";
import { requireOwnedProject } from "@/server/modules/projects";
import { deleteObjects } from "@/server/storage";
import { CLAIM_LINK_TTL_SECONDS } from "./claim";
import { dispatchJobs } from "./dispatch";
import { cancelRunpodJob, runpodConfigured } from "./runpod";
import { closeJobUsage } from "./usage";

export const RANGE_PADDING_MS = 5_000;
export const MAX_PROXY_RANGES = 20;
export const PURGE_MARGIN_MS = 10 * 60_000;
export const PURGE_BATCH = 100;

const ACTIVE: ProcessingJobStatus[] = ["QUEUED", "RUNNING"];

export const hasProxies = (asset: Pick<Asset, "proxyHighKey" | "proxyMediumKey" | "proxyLowKey">) =>
  Boolean(asset.proxyHighKey || asset.proxyMediumKey || asset.proxyLowKey);

type RangeRow = {
  id: string;
  startMs: number;
  endMs: number;
  highKey: string | null;
  mediumKey: string | null;
  lowKey: string | null;
  job: { status: ProcessingJobStatus } | null;
};

export type ProxyRangeStatus = "pending" | "ready" | "failed";

const isReady = (range: RangeRow) => Boolean(range.highKey || range.mediumKey || range.lowKey);
const isLive = (range: RangeRow) =>
  isReady(range) || (range.job !== null && ACTIVE.includes(range.job.status));

export const proxyRangeStatus = (range: RangeRow): ProxyRangeStatus =>
  isReady(range) ? "ready" : isLive(range) ? "pending" : "failed";

export function paddedRange(
  { inMs, outMs }: { inMs: number; outMs: number },
  durationMs: number | null,
) {
  if (outMs <= inMs) {
    throw badRequest("In must be before Out", { code: "INVALID_RANGE" });
  }
  const startMs = Math.max(0, inMs - RANGE_PADDING_MS);
  const padded = outMs + RANGE_PADDING_MS;
  const endMs = durationMs ? Math.min(padded, durationMs) : padded;
  if (endMs <= startMs) {
    throw badRequest("The range is outside the file", { code: "RANGE_OUTSIDE_FILE" });
  }
  return { startMs, endMs };
}

export async function queueProxyRange(
  asset: Asset,
  request: { inMs: number; outMs: number },
  { billable = true }: { billable?: boolean } = {},
) {
  if (asset.kind !== "VIDEO") {
    throw badRequest("Only video files have proxies", { code: "NOT_A_VIDEO" });
  }
  if (!runpodConfigured()) {
    throw conflict("Proxies are not made on the server", { code: "SERVER_PROXIES_OFF" });
  }
  if (hasProxies(asset)) return null;
  const { startMs, endMs } = paddedRange(request, asset.durationMs);

  const queued = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${asset.id}))`;
    const current = await tx.asset.findUniqueOrThrow({ where: { id: asset.id } });
    if (hasProxies(current)) return null;
    const ranges = await tx.assetProxyRange.findMany({
      where: { assetId: asset.id, deletedAt: null },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      include: { job: { select: { status: true } } },
    });
    const live = ranges.filter(isLive);
    const dropped = ranges.filter((range) => !isLive(range)).map((range) => range.id);
    if (dropped.length > 0) {
      await tx.assetProxyRange.updateMany({
        where: { id: { in: dropped } },
        data: { deletedAt: new Date() },
      });
    }

    const covering = live.find((range) => range.startMs <= startMs && range.endMs >= endMs);
    if (covering) return { range: covering, job: null, dropped };
    if (live.length >= MAX_PROXY_RANGES) {
      throw conflict("This file has too many proxy ranges", {
        code: "TOO_MANY_PROXY_RANGES",
        max: MAX_PROXY_RANGES,
      });
    }

    const range = await tx.assetProxyRange.create({
      data: { assetId: asset.id, startMs, endMs },
    });
    const job = await tx.processingJob.create({
      data: {
        assetId: asset.id,
        projectId: asset.projectId,
        userId: asset.ownerId,
        type: "PROXY_RANGE",
        proxyRangeId: range.id,
        billable,
      },
      select: { id: true, assetId: true, type: true },
    });
    return { range, job, dropped };
  });

  if (!queued) return null;
  const { range, job, dropped } = queued;
  if (dropped.length > 0) {
    try {
      await deleteObjects(dropped.flatMap((id) => proxyRangeKeys(asset, id)));
    } catch (err) {
      console.error(`Failed to delete failed proxy ranges of asset ${asset.id}:`, err);
    }
  }
  if (job) await dispatchJobs([job]);
  return {
    id: range.id,
    startMs: range.startMs,
    endMs: range.endMs,
    status: job ? ("pending" as const) : proxyRangeStatus(range as RangeRow),
    created: job !== null,
  };
}

export async function dropProxyRanges(
  asset: Pick<Asset, "id" | "projectId" | "ownerId">,
  rangeIds?: string[],
) {
  const dropped = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${asset.id}))`;
    const ranges = await tx.assetProxyRange.findMany({
      where: {
        assetId: asset.id,
        deletedAt: null,
        ...(rangeIds ? { id: { in: rangeIds } } : {}),
      },
      select: {
        id: true,
        sizeBytes: true,
        job: { select: { id: true, status: true, runpodJobId: true } },
      },
    });
    if (ranges.length === 0) return [];
    const ids = ranges.map((range) => range.id);
    const now = new Date();
    await tx.assetProxyRange.updateMany({
      where: { id: { in: ids } },
      data: { deletedAt: now, sizeBytes: 0n },
    });
    await tx.processingJob.updateMany({
      where: { proxyRangeId: { in: ids }, status: { in: ACTIVE } },
      data: { status: "CANCELLED", finishedAt: now },
    });
    const freed = ranges.reduce((sum, range) => sum + range.sizeBytes, 0n);
    if (freed !== 0n) {
      const { count } = await tx.asset.updateMany({
        where: { id: asset.id, deletedAt: null },
        data: { derivedSizeBytes: { decrement: freed } },
      });
      if (count > 0) {
        await tx.project.update({
          where: { id: asset.projectId },
          data: { sizeBytes: { decrement: freed } },
        });
        await tx.user.update({
          where: { id: asset.ownerId },
          data: { storageUsedBytes: { decrement: freed } },
        });
      }
    }
    return ranges;
  });
  if (dropped.length === 0) return [];

  await Promise.all(
    dropped
      .filter((range) => range.job?.runpodJobId && ACTIVE.includes(range.job.status))
      .map((range) => cancelRunpodJob(range.job!.runpodJobId!)),
  );
  await closeJobUsage(dropped.flatMap((range) => (range.job ? [range.job.id] : [])));
  try {
    await deleteObjects(dropped.flatMap((range) => proxyRangeKeys(asset, range.id)));
  } catch (err) {
    console.error(`Failed to delete proxy ranges of asset ${asset.id}:`, err);
  }
  return dropped.map((range) => range.id);
}

export async function deleteProjectAssetProxyRange(
  userId: string,
  projectId: string,
  assetId: string,
  rangeId: string,
) {
  const project = await requireOwnedProject(userId, projectId);
  const asset = await prisma.asset.findFirst({
    where: { id: assetId, projectId: project.id, deletedAt: null, status: "READY" },
  });
  if (!asset) throw notFound("Asset");
  const dropped = await dropProxyRanges(asset, [rangeId]);
  if (dropped.length === 0) throw notFound("Proxy range");
}

export async function purgeProxyRanges(now = new Date()) {
  const ranges = await prisma.assetProxyRange.findMany({
    where: {
      deletedAt: { lt: new Date(now.getTime() - CLAIM_LINK_TTL_SECONDS * 1000 - PURGE_MARGIN_MS) },
    },
    orderBy: { deletedAt: "asc" },
    take: PURGE_BATCH,
    select: { id: true, asset: { select: { id: true, projectId: true, ownerId: true } } },
  });
  if (ranges.length === 0) return 0;
  await deleteObjects(ranges.flatMap((range) => proxyRangeKeys(range.asset, range.id)));
  const { count } = await prisma.assetProxyRange.deleteMany({
    where: { id: { in: ranges.map((range) => range.id) } },
  });
  return count;
}
