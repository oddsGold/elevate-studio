import "server-only";
import { prisma } from "@/server/db";
import { MAX_JOB_ATTEMPTS } from "./complete";
import { type DispatchedJob, dispatchJobs, mediaWorkerConfigured } from "./dispatch";

export const REDISPATCH_AFTER_MS = 2 * 60_000;
export const QUEUED_LIMIT_MS = 2 * 3600_000;
export const RUNNING_LIMIT_MS = 35 * 60_000;
export const SWEEP_BATCH = 100;

export async function sweepProcessingJobs(now = new Date()) {
  if (!mediaWorkerConfigured()) return { enabled: false } as const;
  const before = (ms: number) => new Date(now.getTime() - ms);

  const cancelled = await prisma.processingJob.updateMany({
    where: { status: "QUEUED", asset: { deletedAt: { not: null } } },
    data: { status: "CANCELLED", finishedAt: now },
  });

  const neverPickedUp = await prisma.processingJob.updateMany({
    where: {
      status: "QUEUED",
      createdAt: { lt: before(QUEUED_LIMIT_MS) },
      OR: [{ startedAt: null }, { startedAt: { lt: before(QUEUED_LIMIT_MS) } }],
    },
    data: {
      status: "FAILED",
      error: "Media worker did not pick up the job",
      finishedAt: now,
    },
  });

  const retried = await prisma.processingJob.updateMany({
    where: {
      status: "RUNNING",
      startedAt: { lt: before(RUNNING_LIMIT_MS) },
      attempts: { lt: MAX_JOB_ATTEMPTS },
    },
    data: { status: "QUEUED", error: "Media worker stopped responding" },
  });

  const stoppedResponding = await prisma.processingJob.updateMany({
    where: { status: "RUNNING", startedAt: { lt: before(RUNNING_LIMIT_MS) } },
    data: {
      status: "FAILED",
      error: "Media worker stopped responding",
      finishedAt: now,
    },
  });

  const waiting = await prisma.$queryRaw<DispatchedJob[]>`
    UPDATE "processing_job" SET "dispatchedAt" = ${now}, "updatedAt" = ${new Date()}
    WHERE "id" IN (
      SELECT "id" FROM "processing_job"
      WHERE "status" = 'QUEUED' AND "dispatchedAt" < ${before(REDISPATCH_AFTER_MS)}
      ORDER BY "dispatchedAt"
      LIMIT ${SWEEP_BATCH}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING "id", "assetId", "type"::text`;
  const sent = await dispatchJobs(waiting);

  return {
    enabled: true,
    cancelled: cancelled.count,
    failed: neverPickedUp.count + stoppedResponding.count,
    retried: retried.count,
    resent: sent.length,
    unsent: waiting.length - sent.length,
  } as const;
}
