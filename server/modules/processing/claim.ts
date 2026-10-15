import "server-only";
import { prisma } from "@/server/db";
import type { ProcessingJobStatus } from "@/server/generated/prisma/client";
import { notFound, unprocessable } from "@/server/http/errors";
import { assetDerivedKey, presignGet, presignPut } from "@/server/storage";
import { jobClaimSchema } from "@/shared/schemas/processing";
import { PROCESSING_OUTPUTS } from "./complete";

export const CLAIM_LINK_TTL_SECONDS = 3 * 3600;

const ACTIVE: ProcessingJobStatus[] = ["QUEUED", "RUNNING"];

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

  const claimable = active.filter((job) => PROCESSING_OUTPUTS[job.type]);
  await prisma.processingJob.updateMany({
    where: { id: { in: claimable.map((job) => job.id) }, status: { in: ACTIVE } },
    data: { status: "RUNNING", startedAt: new Date(), attempts: { increment: 1 } },
  });
  const claimed = await prisma.processingJob.findMany({
    where: { id: { in: claimable.map((job) => job.id) }, status: "RUNNING" },
    orderBy: { createdAt: "asc" },
    select: { id: true, type: true },
  });
  if (claimed.length === 0) return { asset: file, source: null, jobs: [] };

  return {
    asset: file,
    source: await presignGet(asset.sourceKey, { expiresIn: CLAIM_LINK_TTL_SECONDS }),
    jobs: await Promise.all(
      claimed.map(async (job) => {
        const output = PROCESSING_OUTPUTS[job.type]!;
        const key = assetDerivedKey(asset.ownerId, asset.projectId, asset.id, output.name);
        return {
          id: job.id,
          type: job.type,
          upload: {
            url: await presignPut(key, {
              contentType: output.mimeType,
              expiresIn: CLAIM_LINK_TTL_SECONDS,
            }),
            contentType: output.mimeType,
          },
        };
      }),
    ),
  };
}
