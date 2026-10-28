import "server-only";
import { prisma } from "@/server/db";
import type { Asset, ProcessingJobStatus } from "@/server/generated/prisma/client";
import { badRequest, conflict } from "@/server/http/errors";
import { proxyRangeKeys } from "@/server/modules/assets/derived";
import { deleteObjects } from "@/server/storage";
import { dispatchJobs } from "./dispatch";
import { runpodConfigured } from "./runpod";

export const RANGE_PADDING_MS = 5_000;
export const MAX_PROXY_RANGES = 20;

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

const isReady = (range: RangeRow) => Boolean(range.highKey || range.mediumKey || range.lowKey);
const isLive = (range: RangeRow) =>
  isReady(range) || (range.job !== null && ACTIVE.includes(range.job.status));

export function paddedRange(
  { inMs, outMs }: { inMs: number; outMs: number },
  durationMs: number | null,
) {
  const startMs = Math.max(0, inMs - RANGE_PADDING_MS);
  const padded = outMs + RANGE_PADDING_MS;
  const endMs = durationMs ? Math.min(padded, durationMs) : padded;
  if (outMs <= inMs || endMs <= startMs) {
    throw badRequest("The range is outside the file", { code: "RANGE_OUTSIDE_FILE" });
  }
  return { startMs, endMs };
}

export async function queueProxyRange(asset: Asset, request: { inMs: number; outMs: number }) {
  if (asset.kind !== "VIDEO") {
    throw badRequest("Only video files have proxies", { code: "NOT_A_VIDEO" });
  }
  if (!runpodConfigured()) {
    throw conflict("Proxies are not made on the server", { code: "SERVER_PROXIES_OFF" });
  }
  if (hasProxies(asset)) return null;
  const { startMs, endMs } = paddedRange(request, asset.durationMs);

  const { range, job, dropped } = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${asset.id}))`;
    const ranges = await tx.assetProxyRange.findMany({
      where: { assetId: asset.id },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      include: { job: { select: { status: true } } },
    });
    const live = ranges.filter(isLive);
    const dropped = ranges.filter((range) => !isLive(range)).map((range) => range.id);
    if (dropped.length > 0) {
      await tx.assetProxyRange.deleteMany({ where: { id: { in: dropped } } });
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
      },
      select: { id: true, assetId: true, type: true },
    });
    return { range, job, dropped };
  });

  if (dropped.length > 0) {
    try {
      await deleteObjects(dropped.flatMap((id) => proxyRangeKeys(asset, id)));
    } catch (err) {
      console.error(`Failed to delete failed proxy ranges of asset ${asset.id}:`, err);
    }
  }
  if (job) await dispatchJobs([job]);
  return { id: range.id, startMs: range.startMs, endMs: range.endMs, created: job !== null };
}
