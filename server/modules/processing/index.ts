import "server-only";
import { prisma } from "@/server/db";
import type { AssetKind, ProcessingJobType } from "@/server/generated/prisma/client";
import { dispatchJobs } from "./dispatch";

const JOB_TYPES: Record<AssetKind, ProcessingJobType[]> = {
  VIDEO: ["THUMBNAIL", "WAVEFORM"],
  AUDIO: ["WAVEFORM"],
  IMAGE: [],
};

export function processingJobTypes(kind: AssetKind) {
  return JOB_TYPES[kind];
}

export async function queueAssetProcessing(asset: {
  id: string;
  projectId: string;
  ownerId: string;
  kind: AssetKind;
}) {
  const types = processingJobTypes(asset.kind);
  if (types.length === 0) return [];

  const jobs = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${asset.id}))`;
    const active = await tx.processingJob.findMany({
      where: { assetId: asset.id, status: { in: ["QUEUED", "RUNNING"] } },
      select: { type: true },
    });
    const missing = types.filter((type) => !active.some((job) => job.type === type));
    return tx.processingJob.createManyAndReturn({
      data: missing.map((type) => ({
        assetId: asset.id,
        projectId: asset.projectId,
        userId: asset.ownerId,
        type,
      })),
      select: { id: true, assetId: true, type: true },
    });
  });

  if (jobs.length > 0) await dispatchJobs(jobs);
  return jobs;
}

export { completeProcessingJob, processingOutputKey } from "./complete";
