import "server-only";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import type { ProcessingJob, ProcessingJobType } from "@/server/generated/prisma/client";
import { processingPaused } from "@/server/modules/system";
import { runpodConfigured, startRunpodJob } from "./runpod";
import { SIGNATURE_HEADER, signProcessingRequest, TIMESTAMP_HEADER } from "./signature";

export type DispatchedJob = Pick<ProcessingJob, "id" | "assetId" | "type">;

export const DISPATCH_TIMEOUT_MS = 5_000;
export const MAX_JOBS_PER_DISPATCH = 10;

export const RUNPOD_JOB_TYPES: ProcessingJobType[] = ["PROXY", "PROXY_RANGE"];

export const runsOnRunpod = (type: ProcessingJobType) => RUNPOD_JOB_TYPES.includes(type);

export function mediaWorkerConfigured() {
  return Boolean(env.MEDIA_WORKER_URL && env.PROCESSING_HMAC_SECRET);
}

function batches(jobs: DispatchedJob[]) {
  const byAsset = new Map<string, string[]>();
  for (const job of jobs) {
    const ids = byAsset.get(job.assetId) ?? [];
    if (!ids.includes(job.id)) ids.push(job.id);
    byAsset.set(job.assetId, ids);
  }
  return [...byAsset].flatMap(([assetId, ids]) =>
    Array.from({ length: Math.ceil(ids.length / MAX_JOBS_PER_DISPATCH) }, (_, i) => ({
      assetId,
      jobIds: ids.slice(i * MAX_JOBS_PER_DISPATCH, (i + 1) * MAX_JOBS_PER_DISPATCH),
    })),
  );
}

async function send(url: string, secret: string, batch: { assetId: string; jobIds: string[] }) {
  const body = JSON.stringify(batch);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [TIMESTAMP_HEADER]: timestamp,
      [SIGNATURE_HEADER]: signProcessingRequest(secret, timestamp, body),
    },
    body,
    signal: AbortSignal.timeout(DISPATCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Media worker answered ${response.status}`);
}

async function dispatchToRunpod(jobs: DispatchedJob[]) {
  if (!runpodConfigured()) return [];
  const ids = [...new Set(jobs.map((job) => job.id))];
  const sent = await Promise.all(
    ids.map(async (id) => {
      try {
        const runpodJobId = await startRunpodJob([id]);
        await prisma.processingJob.updateMany({
          where: { id, status: { in: ["QUEUED", "RUNNING"] } },
          data: { runpodJobId },
        });
        return [id];
      } catch (err) {
        console.error(`Failed to send job ${id} to Runpod:`, err);
        return [];
      }
    }),
  );
  return sent.flat();
}

async function dispatchToWorker(jobs: DispatchedJob[]): Promise<string[]> {
  const secret = env.PROCESSING_HMAC_SECRET;
  if (!env.MEDIA_WORKER_URL || !secret || jobs.length === 0) return [];
  const url = new URL("/jobs", env.MEDIA_WORKER_URL).toString();

  const sent = await Promise.all(
    batches(jobs).map(async (batch) => {
      try {
        await send(url, secret, batch);
        return batch.jobIds;
      } catch (err) {
        console.error(`Failed to send jobs of asset ${batch.assetId} to the media worker:`, err);
        return [];
      }
    }),
  );
  return sent.flat();
}

export async function dispatchJobs(jobs: DispatchedJob[]): Promise<string[]> {
  if (jobs.length === 0 || (await processingPaused())) return [];
  const proxies = jobs.filter((job) => runsOnRunpod(job.type));
  const rest = jobs.filter((job) => !runsOnRunpod(job.type));
  const [runpod, worker] = await Promise.all([dispatchToRunpod(proxies), dispatchToWorker(rest)]);
  return [...runpod, ...worker];
}
