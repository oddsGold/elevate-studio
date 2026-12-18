import "server-only";
import { prisma } from "@/server/db";
import { getSwitches, processingResumedRecently } from "@/server/modules/system";
import type { ProcessingJobStatus } from "@/server/generated/prisma/client";
import { MAX_JOB_ATTEMPTS } from "./complete";
import { type DispatchedJob, dispatchJobs, mediaWorkerConfigured, runsOnRunpod } from "./dispatch";
import { purgeProxyRanges } from "./range";
import { cancelRunpodJob, runpodConfigured, runpodJobAlive } from "./runpod";
import { closeJobUsage } from "./usage";

export const REDISPATCH_AFTER_MS = 2 * 60_000;
export const QUEUED_LIMIT_MS = 2 * 3600_000;
export const SILENCE_LIMIT_MS = 5 * 60_000;
export const SWEEP_BATCH = 100;

const ACTIVE: ProcessingJobStatus[] = ["QUEUED", "RUNNING"];
const STOPPED_RESPONDING = "Media worker stopped responding";

type WaitingJob = DispatchedJob & { runpodJobId: string | null };

async function stillInRunpod(job: WaitingJob) {
  if (!runsOnRunpod(job.type) || !job.runpodJobId) return false;
  try {
    return await runpodJobAlive(job.runpodJobId);
  } catch (err) {
    console.error(`Failed to check Runpod job ${job.runpodJobId}:`, err);
    return true;
  }
}

export async function sweepProcessingJobs(now = new Date()) {
  if (!mediaWorkerConfigured() && !runpodConfigured()) return { enabled: false } as const;
  const before = (ms: number) => new Date(now.getTime() - ms);

  const orphaned = await prisma.processingJob.findMany({
    where: {
      status: { in: ACTIVE },
      runpodJobId: { not: null },
      asset: { deletedAt: { not: null } },
    },
    select: { id: true, runpodJobId: true },
  });
  await Promise.all(orphaned.map((job) => cancelRunpodJob(job.runpodJobId!)));
  const cancelled = await prisma.processingJob.updateManyAndReturn({
    where: {
      status: { in: ACTIVE },
      asset: { deletedAt: { not: null } },
      OR: [{ status: "QUEUED" }, { id: { in: orphaned.map((job) => job.id) } }],
    },
    data: { status: "CANCELLED", finishedAt: now },
    select: { id: true },
  });

  const switches = await getSwitches();
  const holdQueue = switches.processingPaused || processingResumedRecently(switches, now);
  const neverPickedUp = holdQueue
    ? []
    : await prisma.processingJob.updateManyAndReturn({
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
        select: { id: true },
      });

  const silent = {
    status: "RUNNING" as const,
    OR: [
      { heartbeatAt: { lt: before(SILENCE_LIMIT_MS) } },
      { heartbeatAt: null, startedAt: { lt: before(SILENCE_LIMIT_MS) } },
    ],
  };
  const stale = await prisma.processingJob.findMany({
    where: { ...silent, runpodJobId: { not: null } },
    select: { runpodJobId: true },
  });
  await Promise.all(stale.map((job) => cancelRunpodJob(job.runpodJobId!)));

  const retried = await prisma.processingJob.updateManyAndReturn({
    where: { ...silent, attempts: { lt: MAX_JOB_ATTEMPTS } },
    data: { status: "QUEUED", error: STOPPED_RESPONDING, runpodJobId: null },
    select: { id: true },
  });

  const stoppedResponding = await prisma.processingJob.updateManyAndReturn({
    where: silent,
    data: { status: "FAILED", error: STOPPED_RESPONDING, finishedAt: now },
    select: { id: true },
  });
  await closeJobUsage(
    [...cancelled, ...neverPickedUp, ...retried, ...stoppedResponding].map((job) => job.id),
    now,
  );

  const waiting = await prisma.$queryRaw<WaitingJob[]>`
    UPDATE "processing_job" SET "dispatchedAt" = ${now}, "updatedAt" = ${new Date()}
    WHERE "id" IN (
      SELECT "id" FROM "processing_job"
      WHERE "status" = 'QUEUED' AND "dispatchedAt" < ${before(REDISPATCH_AFTER_MS)}
      ORDER BY "dispatchedAt"
      LIMIT ${SWEEP_BATCH}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING "id", "assetId", "type"::text, "runpodJobId"`;
  const alive = await Promise.all(waiting.map(stillInRunpod));
  const due = waiting.filter((_, i) => !alive[i]);
  const sent = await dispatchJobs(due);
  const purgedRanges = await purgeProxyRanges(now);

  return {
    enabled: true,
    cancelled: cancelled.length,
    failed: neverPickedUp.length + stoppedResponding.length,
    retried: retried.length,
    resent: sent.length,
    unsent: due.length - sent.length,
    queuedInRunpod: waiting.length - due.length,
    purgedRanges,
  } as const;
}
