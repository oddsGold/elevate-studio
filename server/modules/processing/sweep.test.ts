import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import type { ProcessingJobStatus } from "@/server/generated/prisma/client";
import { createProject } from "@/server/modules/projects";
import { createUser, resetDatabase } from "@/test/db";
import { MAX_JOB_ATTEMPTS } from "./complete";
import {
  QUEUED_LIMIT_MS,
  REDISPATCH_AFTER_MS,
  RUNNING_LIMIT_MS,
  SWEEP_BATCH,
  sweepProcessingJobs,
} from "./sweep";

const SECRET = "processing-secret-for-tests-0123456789";
const NOW = new Date("2026-10-14T12:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const MINUTE = 60_000;

let sent: { assetId: string; jobIds: string[] }[];
let workerDown: boolean;

async function createAsset(deletedAt: Date | null = null) {
  const user = await createUser();
  const project = await createProject(user.id, "Promo");
  return prisma.asset.create({
    data: {
      projectId: project.id,
      ownerId: user.id,
      uploadedById: user.id,
      kind: "VIDEO",
      originalName: "Clip.mp4",
      mimeType: "video/mp4",
      sizeBytes: 1n,
      sourceKey: "unused",
      status: "READY",
      deletedAt,
    },
  });
}

async function createJob(
  asset: { id: string; projectId: string; ownerId: string },
  data: {
    status?: ProcessingJobStatus;
    createdAt?: Date;
    dispatchedAt?: Date;
    startedAt?: Date;
    attempts?: number;
  },
) {
  return prisma.processingJob.create({
    data: {
      assetId: asset.id,
      projectId: asset.projectId,
      userId: asset.ownerId,
      type: "WAVEFORM",
      createdAt: data.createdAt ?? data.dispatchedAt ?? NOW,
      ...data,
    },
  });
}

const reload = (id: string) => prisma.processingJob.findUniqueOrThrow({ where: { id } });

beforeEach(async () => {
  env.PROCESSING_HMAC_SECRET = SECRET;
  env.MEDIA_WORKER_URL = "https://media.example.test";
  await resetDatabase();
  sent = [];
  workerDown = false;
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    if (workerDown) throw new Error("connect ECONNREFUSED");
    sent.push(JSON.parse(init.body as string));
    return Response.json({ started: true }, { status: 202 });
  });
});

afterEach(() => {
  env.PROCESSING_HMAC_SECRET = undefined;
  env.MEDIA_WORKER_URL = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("sweepProcessingJobs", () => {
  it("sends a waiting job again once the worker has had time to take it", async () => {
    const asset = await createAsset();
    const fresh = await createJob(asset, { dispatchedAt: ago(REDISPATCH_AFTER_MS - MINUTE) });
    const stale = await createJob(asset, { dispatchedAt: ago(REDISPATCH_AFTER_MS + MINUTE) });

    expect(await sweepProcessingJobs(NOW)).toEqual({
      enabled: true,
      cancelled: 0,
      failed: 0,
      retried: 0,
      resent: 1,
      unsent: 0,
    });
    expect(sent).toEqual([{ assetId: asset.id, jobIds: [stale.id] }]);
    expect((await reload(stale.id)).dispatchedAt).toEqual(NOW);
    expect((await reload(fresh.id)).dispatchedAt).toEqual(fresh.dispatchedAt);
  });

  it("does not send a job twice when two sweeps overlap", async () => {
    const asset = await createAsset();
    await createJob(asset, { dispatchedAt: ago(REDISPATCH_AFTER_MS + MINUTE) });

    await Promise.all([sweepProcessingJobs(NOW), sweepProcessingJobs(NOW)]);

    expect(sent).toHaveLength(1);
  });

  it("tries again on the next sweep while the worker is down", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const asset = await createAsset();
    const job = await createJob(asset, { dispatchedAt: ago(REDISPATCH_AFTER_MS + MINUTE) });
    workerDown = true;

    expect(await sweepProcessingJobs(NOW)).toMatchObject({ resent: 0, unsent: 1 });
    expect((await reload(job.id)).status).toBe("QUEUED");

    workerDown = false;
    const later = new Date(NOW.getTime() + REDISPATCH_AFTER_MS + MINUTE);
    expect(await sweepProcessingJobs(later)).toMatchObject({ resent: 1, unsent: 0 });
  });

  it("sends at most one batch of jobs per sweep", async () => {
    const asset = await createAsset();
    await prisma.processingJob.createMany({
      data: Array.from({ length: SWEEP_BATCH + 5 }, () => ({
        assetId: asset.id,
        projectId: asset.projectId,
        userId: asset.ownerId,
        type: "WAVEFORM" as const,
        createdAt: ago(10 * MINUTE),
        dispatchedAt: ago(10 * MINUTE),
      })),
    });

    expect(await sweepProcessingJobs(NOW)).toMatchObject({ resent: SWEEP_BATCH });
    expect(await prisma.processingJob.count({ where: { dispatchedAt: { lt: NOW } } })).toBe(5);
  });

  it("fails a job the worker never picked up", async () => {
    const asset = await createAsset();
    const job = await createJob(asset, {
      createdAt: ago(QUEUED_LIMIT_MS + MINUTE),
      dispatchedAt: ago(MINUTE),
    });

    expect(await sweepProcessingJobs(NOW)).toMatchObject({ failed: 1, resent: 0 });
    expect(await reload(job.id)).toMatchObject({
      status: "FAILED",
      error: "Media worker did not pick up the job",
      finishedAt: NOW,
    });
  });

  it("does not fail a retried job for its age while it is waiting again", async () => {
    const asset = await createAsset();
    const job = await createJob(asset, {
      createdAt: ago(QUEUED_LIMIT_MS + MINUTE),
      startedAt: ago(10 * MINUTE),
      dispatchedAt: ago(REDISPATCH_AFTER_MS + MINUTE),
      attempts: 1,
    });

    expect(await sweepProcessingJobs(NOW)).toMatchObject({ failed: 0, resent: 1 });
    expect((await reload(job.id)).status).toBe("QUEUED");

    const later = new Date(NOW.getTime() + QUEUED_LIMIT_MS);
    expect(await sweepProcessingJobs(later)).toMatchObject({ failed: 1 });
  });

  it("sends a stuck job again while it has attempts left", async () => {
    const asset = await createAsset();
    const stuck = await createJob(asset, {
      status: "RUNNING",
      startedAt: ago(RUNNING_LIMIT_MS + MINUTE),
      dispatchedAt: ago(RUNNING_LIMIT_MS + 2 * MINUTE),
      attempts: 1,
    });

    expect(await sweepProcessingJobs(NOW)).toMatchObject({ retried: 1, failed: 0, resent: 1 });
    expect(await reload(stuck.id)).toMatchObject({
      status: "QUEUED",
      error: "Media worker stopped responding",
      dispatchedAt: NOW,
      finishedAt: null,
    });
    expect(sent).toEqual([{ assetId: asset.id, jobIds: [stuck.id] }]);
  });

  it("fails a job that has been running longer than the worker allows", async () => {
    const asset = await createAsset();
    const stuck = await createJob(asset, {
      status: "RUNNING",
      startedAt: ago(RUNNING_LIMIT_MS + MINUTE),
      attempts: MAX_JOB_ATTEMPTS,
    });
    const busy = await createJob(asset, {
      status: "RUNNING",
      startedAt: ago(RUNNING_LIMIT_MS - MINUTE),
    });

    expect(await sweepProcessingJobs(NOW)).toMatchObject({ failed: 1 });
    expect(await reload(stuck.id)).toMatchObject({
      status: "FAILED",
      error: "Media worker stopped responding",
    });
    expect((await reload(busy.id)).status).toBe("RUNNING");
    expect(sent).toEqual([]);
  });

  it("cancels waiting jobs of deleted files instead of sending them", async () => {
    const asset = await createAsset(ago(MINUTE));
    const job = await createJob(asset, { dispatchedAt: ago(REDISPATCH_AFTER_MS + MINUTE) });

    expect(await sweepProcessingJobs(NOW)).toMatchObject({ cancelled: 1, resent: 0 });
    expect((await reload(job.id)).status).toBe("CANCELLED");
    expect(sent).toEqual([]);
  });

  it("leaves finished jobs alone", async () => {
    const asset = await createAsset();
    const job = await createJob(asset, {
      status: "SUCCEEDED",
      createdAt: ago(QUEUED_LIMIT_MS + MINUTE),
      startedAt: ago(RUNNING_LIMIT_MS + MINUTE),
    });

    expect(await sweepProcessingJobs(NOW)).toMatchObject({
      cancelled: 0,
      failed: 0,
      retried: 0,
      resent: 0,
    });
    expect((await reload(job.id)).status).toBe("SUCCEEDED");
  });

  it("does nothing while the worker is not set up", async () => {
    env.MEDIA_WORKER_URL = undefined;
    const asset = await createAsset();
    const job = await createJob(asset, { createdAt: ago(QUEUED_LIMIT_MS + MINUTE) });

    expect(await sweepProcessingJobs(NOW)).toEqual({ enabled: false });
    expect((await reload(job.id)).status).toBe("QUEUED");
  });
});
