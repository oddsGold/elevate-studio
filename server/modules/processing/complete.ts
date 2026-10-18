import "server-only";
import { prisma } from "@/server/db";
import type { Asset, ProcessingJobType } from "@/server/generated/prisma/client";
import { notFound, unprocessable } from "@/server/http/errors";
import { PROCESSED_FILES, saveDerivedKey } from "@/server/modules/assets/derived";
import { assetDerivedKey, headObject } from "@/server/storage";
import { jobCompleteSchema } from "@/shared/schemas/processing";

export const PROCESSING_OUTPUTS: Partial<
  Record<ProcessingJobType, (typeof PROCESSED_FILES)[keyof typeof PROCESSED_FILES]>
> = {
  THUMBNAIL: PROCESSED_FILES.thumbnail,
  WAVEFORM: PROCESSED_FILES.waveform,
};

const ACTIVE = ["QUEUED", "RUNNING"] as const;

export const MAX_JOB_ATTEMPTS = 3;

export function processingOutputKey(
  asset: Pick<Asset, "id" | "projectId" | "ownerId">,
  type: ProcessingJobType,
) {
  const output = PROCESSING_OUTPUTS[type];
  return output ? assetDerivedKey(asset.ownerId, asset.projectId, asset.id, output.name) : null;
}

async function finishJob(
  id: string,
  data: { status: "SUCCEEDED" | "FAILED" | "CANCELLED"; error?: string | null },
) {
  await prisma.processingJob.updateMany({
    where: { id, status: { in: [...ACTIVE] } },
    data: { ...data, finishedAt: new Date() },
  });
  return prisma.processingJob.findUniqueOrThrow({
    where: { id },
    select: { id: true, status: true },
  });
}

async function retryJob(id: string, error: string) {
  const { count } = await prisma.processingJob.updateMany({
    where: {
      id,
      status: { in: [...ACTIVE] },
      attempts: { lt: MAX_JOB_ATTEMPTS },
      asset: { deletedAt: null },
    },
    data: { status: "QUEUED", error, dispatchedAt: new Date() },
  });
  return count > 0 ? { id, status: "QUEUED" as const } : null;
}

export async function completeProcessingJob(jobId: string, input: unknown) {
  const result = jobCompleteSchema.parse(input);
  const job = await prisma.processingJob.findUnique({
    where: { id: jobId },
    include: { asset: true },
  });
  if (!job) throw notFound("Job");
  if (!(ACTIVE as readonly string[]).includes(job.status))
    return { id: job.id, status: job.status };

  if (result.status === "failed") {
    return (
      (await retryJob(job.id, result.error)) ??
      finishJob(job.id, { status: "FAILED", error: result.error })
    );
  }

  const output = PROCESSING_OUTPUTS[job.type];
  if (!output) {
    throw unprocessable("This job type can't be completed yet", { code: "JOB_TYPE_UNSUPPORTED" });
  }

  const { asset } = job;
  if (asset.deletedAt) return finishJob(job.id, { status: "CANCELLED" });

  const key = assetDerivedKey(asset.ownerId, asset.projectId, asset.id, output.name);
  if (!(await headObject(key))) {
    throw unprocessable("Job result was not uploaded", { code: "OUTPUT_MISSING" });
  }

  const saved = await saveDerivedKey(asset, output.field, key);
  if (!saved) return finishJob(job.id, { status: "CANCELLED" });
  return finishJob(job.id, { status: "SUCCEEDED", error: null });
}
