import "server-only";
import { prisma } from "@/server/db";
import type {
  Asset,
  ProcessingJobStatus,
  ProcessingJobType,
} from "@/server/generated/prisma/client";
import { notFound, unprocessable } from "@/server/http/errors";
import {
  PROCESSED_FILES,
  PROXY_FILES,
  PROXY_RANGE_LEVELS,
  type ProxyRangeLevel,
  proxyRangeKey,
} from "@/server/modules/assets/derived";
import { assetDerivedKey, presignGet, presignPut } from "@/server/storage";
import { processingPaused } from "@/server/modules/system";
import { jobClaimSchema, PROXY_OUTPUTS, type ProxyOutput } from "@/shared/schemas/processing";
import { PROCESSING_OUTPUTS } from "./complete";
import { closeJobUsage, reserveJobUsage } from "./usage";

export const CLAIM_LINK_TTL_SECONDS = 3 * 3600;

const ACTIVE: ProcessingJobStatus[] = ["QUEUED", "RUNNING"];

type Upload = { url: string; contentType: string };

export type ClaimedJob =
  | { id: string; type: "THUMBNAIL"; upload: Upload; poster: Upload }
  | {
      id: string;
      type: Exclude<ProcessingJobType, "THUMBNAIL" | "PROXY" | "PROXY_RANGE">;
      upload: Upload;
    }
  | { id: string; type: "PROXY"; full: boolean; uploads: Record<ProxyOutput, Upload> }
  | {
      id: string;
      type: "PROXY_RANGE";
      startMs: number;
      endMs: number;
      uploads: Record<ProxyRangeLevel, Upload> & { audio?: Upload };
    };

async function linkFor(key: string, contentType: string): Promise<Upload> {
  return {
    url: await presignPut(key, { contentType, expiresIn: CLAIM_LINK_TTL_SECONDS }),
    contentType,
  };
}

const uploadLink = (asset: Asset, file: { name: string; mimeType: string }) =>
  linkFor(assetDerivedKey(asset.ownerId, asset.projectId, asset.id, file.name), file.mimeType);

async function audioCopyMaker(asset: Asset) {
  if (asset.audioProxyKey) return null;
  const makers = await prisma.processingJob.findMany({
    where: { assetId: asset.id, type: { in: ["PROXY", "PROXY_RANGE"] }, status: { in: ACTIVE } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, type: true },
  });
  if (makers.some((job) => job.type === "PROXY")) return null;
  return makers[0]?.id ?? null;
}

async function rangeUploads(asset: Asset, rangeId: string, withAudio: boolean) {
  const levels = await Promise.all(
    PROXY_RANGE_LEVELS.map(async (level) => [
      level,
      await linkFor(proxyRangeKey(asset, rangeId, level), PROXY_FILES[level].mimeType),
    ]),
  );
  return {
    ...(Object.fromEntries(levels) as Record<ProxyRangeLevel, Upload>),
    ...(withAudio ? { audio: await uploadLink(asset, PROXY_FILES.audio) } : {}),
  };
}

export async function claimProcessingJobs(input: unknown) {
  const { jobIds } = jobClaimSchema.parse(input);
  const ids = [...new Set(jobIds)];
  const jobs = await prisma.processingJob.findMany({
    where: { id: { in: ids } },
    include: { asset: true },
  });
  if (jobs.length !== ids.length) throw notFound("Job");

  const { asset } = jobs[0];
  if (jobs.some((job) => job.assetId !== asset.id)) {
    throw unprocessable("Jobs belong to different files", { code: "JOBS_FROM_DIFFERENT_FILES" });
  }

  const active = jobs.filter((job) => ACTIVE.includes(job.status));
  const file = { id: asset.id, kind: asset.kind, sizeBytes: Number(asset.sizeBytes) };

  if (asset.deletedAt) {
    await prisma.processingJob.updateMany({
      where: { id: { in: active.map((job) => job.id) }, status: { in: ACTIVE } },
      data: { status: "CANCELLED", finishedAt: new Date() },
    });
    await closeJobUsage(active.map((job) => job.id));
    return { asset: file, source: null, jobs: [] };
  }
  if (await processingPaused()) return { asset: file, source: null, jobs: [] };

  const claimable = active.filter(
    (job) =>
      job.type === "PROXY" ||
      (job.type === "PROXY_RANGE" && job.proxyRangeId) ||
      PROCESSING_OUTPUTS[job.type],
  );
  const now = new Date();
  await prisma.processingJob.updateMany({
    where: { id: { in: claimable.map((job) => job.id) }, status: { in: ACTIVE } },
    data: { status: "RUNNING", startedAt: now, heartbeatAt: now, attempts: { increment: 1 } },
  });
  const running = await prisma.processingJob.findMany({
    where: { id: { in: claimable.map((job) => job.id) }, status: "RUNNING" },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      type: true,
      full: true,
      billable: true,
      userId: true,
      projectId: true,
      proxyRange: true,
    },
  });
  const refusals = await Promise.all(
    running.map((job) =>
      job.billable
        ? reserveJobUsage(
            {
              ...job,
              mediaMs: job.proxyRange
                ? job.proxyRange.endMs - job.proxyRange.startMs
                : asset.durationMs,
            },
            now,
          )
        : null,
    ),
  );
  await Promise.all(
    running.map((job, i) =>
      refusals[i]
        ? prisma.processingJob.updateMany({
            where: { id: job.id, status: "RUNNING" },
            data: { status: "FAILED", error: refusals[i], finishedAt: new Date() },
          })
        : null,
    ),
  );
  const claimed = running.filter((_, i) => !refusals[i]);
  if (claimed.length === 0) return { asset: file, source: null, jobs: [] };
  const audioMaker = claimed.some((job) => job.type === "PROXY_RANGE")
    ? await audioCopyMaker(asset)
    : null;

  return {
    asset: file,
    source: await presignGet(asset.sourceKey, { expiresIn: CLAIM_LINK_TTL_SECONDS }),
    jobs: await Promise.all(
      claimed.map(async (job): Promise<ClaimedJob> => {
        if (job.type === "PROXY_RANGE") {
          if (!job.proxyRange) throw new Error(`Job ${job.id} has no proxy range`);
          return {
            id: job.id,
            type: job.type,
            startMs: job.proxyRange.startMs,
            endMs: job.proxyRange.endMs,
            uploads: await rangeUploads(asset, job.proxyRange.id, audioMaker === job.id),
          };
        }
        if (job.type === "PROXY") {
          const uploads = await Promise.all(
            PROXY_OUTPUTS.map(async (name) => [name, await uploadLink(asset, PROXY_FILES[name])]),
          );
          return {
            id: job.id,
            type: job.type,
            full: job.full,
            uploads: Object.fromEntries(uploads) as Record<ProxyOutput, Upload>,
          };
        }
        const upload = await uploadLink(asset, PROCESSING_OUTPUTS[job.type]!);
        if (job.type === "THUMBNAIL") {
          return {
            id: job.id,
            type: job.type,
            upload,
            poster: await uploadLink(asset, PROCESSED_FILES.poster),
          };
        }
        return { id: job.id, type: job.type, upload };
      }),
    ),
  };
}
