import "server-only";
import { prisma } from "@/server/db";
import type { ProcessingJobStatus, ProcessingJobType } from "@/server/generated/prisma/client";
import { ApiError } from "@/server/http/errors";
import { releaseUsage, reserveUsage, settleUsage } from "@/server/modules/usage/ledger";
import {
  PROCESSING_MACHINES,
  processingCostMicroUsd,
  type ProcessingMachine,
  type UsageKind,
} from "@/shared/constants/plans";
import { runsOnRunpod } from "./dispatch";

export const USAGE_HOLD_TTL_MS = 3 * 3600_000;
export const PREVIEW_RESERVE_SECONDS = 10 * 60;
export const PROXY_RESERVE_SECONDS = 60 * 60;
export const PROXY_SECONDS_PER_MEDIA_SECOND = 1.5;

const CHARGED: ProcessingJobStatus[] = ["SUCCEEDED", "DEFERRED", "CANCELLED"];
const REFUNDED: ProcessingJobStatus[] = ["QUEUED", "FAILED"];

export type JobToReserve = {
  id: string;
  type: ProcessingJobType;
  userId: string;
  projectId: string;
  mediaMs: number | null;
};

export const machineOf = (type: ProcessingJobType): ProcessingMachine =>
  runsOnRunpod(type) ? "RUNPOD_CPU5C_8" : "CLOUDFLARE_STANDARD_2";

const kindOf = (type: ProcessingJobType): UsageKind => (runsOnRunpod(type) ? "PROXY" : "PREVIEW");

export function reserveSeconds(job: Pick<JobToReserve, "type" | "mediaMs">) {
  if (!runsOnRunpod(job.type)) return PREVIEW_RESERVE_SECONDS;
  if (!job.mediaMs) return PROXY_RESERVE_SECONDS;
  return Math.ceil((job.mediaMs / 1000) * PROXY_SECONDS_PER_MEDIA_SECOND);
}

export async function reserveJobUsage(job: JobToReserve, now = new Date()) {
  const open = await prisma.usageHold.findMany({
    where: { jobId: job.id, status: "RESERVED" },
    select: { id: true },
  });
  for (const hold of open) await releaseUsage(hold.id);

  try {
    await reserveUsage(
      {
        userId: job.userId,
        kind: kindOf(job.type),
        costMicroUsd: processingCostMicroUsd(machineOf(job.type), reserveSeconds(job)),
        ttlMs: USAGE_HOLD_TTL_MS,
        projectId: job.projectId,
        jobId: job.id,
      },
      now,
    );
    return null;
  } catch (err) {
    if (err instanceof ApiError && err.status === 402) {
      return String(err.details?.code ?? "USAGE_LIMIT_REACHED");
    }
    throw err;
  }
}

async function workedSeconds(
  job: { id: string; assetId: string; startedAt: Date | null; finishedAt: Date | null },
  now: Date,
) {
  if (!job.startedAt) return 0;
  const end = job.finishedAt ?? now;
  const before = await prisma.processingJob.aggregate({
    where: {
      assetId: job.assetId,
      startedAt: job.startedAt,
      id: { not: job.id },
      finishedAt: { lte: end },
    },
    _max: { finishedAt: true },
  });
  const sibling = before._max.finishedAt;
  const start = sibling && sibling > job.startedAt ? sibling : job.startedAt;
  return Math.max(0, end.getTime() - start.getTime()) / 1000;
}

export async function closeJobUsage(jobIds: string[], now = new Date()) {
  if (jobIds.length === 0) return;
  const holds = await prisma.usageHold.findMany({
    where: { jobId: { in: jobIds } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, jobId: true, status: true, entry: { select: { id: true } } },
  });
  const latest = new Map<string, (typeof holds)[number]>();
  for (const hold of holds) if (!latest.has(hold.jobId!)) latest.set(hold.jobId!, hold);
  const open = [...latest.values()].filter(
    (hold) => !hold.entry && (hold.status === "RESERVED" || hold.status === "EXPIRED"),
  );
  if (open.length === 0) return;

  const jobs = await prisma.processingJob.findMany({
    where: { id: { in: open.map((hold) => hold.jobId!) } },
    select: {
      id: true,
      assetId: true,
      type: true,
      status: true,
      startedAt: true,
      finishedAt: true,
      asset: { select: { originalName: true } },
    },
  });
  const byId = new Map(jobs.map((job) => [job.id, job]));

  for (const hold of open) {
    const job = byId.get(hold.jobId!);
    if (!job || REFUNDED.includes(job.status)) {
      await releaseUsage(hold.id);
      continue;
    }
    if (!CHARGED.includes(job.status)) continue;
    const machine = machineOf(job.type);
    const seconds = await workedSeconds(job, now);
    await settleUsage(hold.id, {
      costMicroUsd: processingCostMicroUsd(machine, seconds),
      units: {
        machine: PROCESSING_MACHINES[machine].name,
        seconds,
        microUsdPerSecond: PROCESSING_MACHINES[machine].microUsdPerSecond,
        jobType: job.type,
        jobStatus: job.status,
        assetName: job.asset.originalName,
      },
    });
  }
}
