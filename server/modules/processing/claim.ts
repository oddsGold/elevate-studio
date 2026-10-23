import "server-only";
import { prisma } from "@/server/db";
import type {
  Asset,
  ProcessingJobStatus,
  ProcessingJobType,
} from "@/server/generated/prisma/client";
import { notFound, unprocessable } from "@/server/http/errors";
import { PROXY_FILES } from "@/server/modules/assets/derived";
import { assetDerivedKey, presignGet, presignPut } from "@/server/storage";
import { jobClaimSchema, PROXY_OUTPUTS, type ProxyOutput } from "@/shared/schemas/processing";
import { PROCESSING_OUTPUTS } from "./complete";

export const CLAIM_LINK_TTL_SECONDS = 3 * 3600;

const ACTIVE: ProcessingJobStatus[] = ["QUEUED", "RUNNING"];

type Upload = { url: string; contentType: string };

export type ClaimedJob =
  | { id: string; type: Exclude<ProcessingJobType, "PROXY">; upload: Upload }
  | { id: string; type: "PROXY"; full: boolean; uploads: Record<ProxyOutput, Upload> };

async function uploadLink(asset: Asset, file: { name: string; mimeType: string }): Promise<Upload> {
  const key = assetDerivedKey(asset.ownerId, asset.projectId, asset.id, file.name);
  return {
    url: await presignPut(key, { contentType: file.mimeType, expiresIn: CLAIM_LINK_TTL_SECONDS }),
    contentType: file.mimeType,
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
    return { asset: file, source: null, jobs: [] };
  }

  const claimable = active.filter((job) => job.type === "PROXY" || PROCESSING_OUTPUTS[job.type]);
  const now = new Date();
  await prisma.processingJob.updateMany({
    where: { id: { in: claimable.map((job) => job.id) }, status: { in: ACTIVE } },
    data: { status: "RUNNING", startedAt: now, heartbeatAt: now, attempts: { increment: 1 } },
  });
  const claimed = await prisma.processingJob.findMany({
    where: { id: { in: claimable.map((job) => job.id) }, status: "RUNNING" },
    orderBy: { createdAt: "asc" },
    select: { id: true, type: true, full: true },
  });
  if (claimed.length === 0) return { asset: file, source: null, jobs: [] };

  return {
    asset: file,
    source: await presignGet(asset.sourceKey, { expiresIn: CLAIM_LINK_TTL_SECONDS }),
    jobs: await Promise.all(
      claimed.map(async (job): Promise<ClaimedJob> => {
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
        return {
          id: job.id,
          type: job.type,
          upload: await uploadLink(asset, PROCESSING_OUTPUTS[job.type]!),
        };
      }),
    ),
  };
}
