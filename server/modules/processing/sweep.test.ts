import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import type { ProcessingJobStatus, ProcessingJobType } from "@/server/generated/prisma/client";
import { createProject } from "@/server/modules/projects";
import { processingCostMicroUsd } from "@/shared/constants/plans";
import { createUser, resetDatabase } from "@/test/db";
import { MAX_JOB_ATTEMPTS } from "./complete";
import { RUNPOD_API_URL } from "./runpod";
import { reserveJobUsage } from "./usage";
import {
  QUEUED_LIMIT_MS,
  REDISPATCH_AFTER_MS,
  SILENCE_LIMIT_MS,
  SWEEP_BATCH,
  sweepProcessingJobs,
} from "./sweep";

const SECRET = "processing-secret-for-tests-0123456789";
const NOW = new Date("2026-10-14T12:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const MINUTE = 60_000;

let sent: { assetId: string; jobIds: string[] }[];
let workerDown: boolean;
let runpodCalls: { method: string; path: string; body?: unknown }[];
let runpodStatus: Record<string, string>;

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
    type?: ProcessingJobType;
    status?: ProcessingJobStatus;
    createdAt?: Date;
    dispatchedAt?: Date;
    startedAt?: Date;
    heartbeatAt?: Date;
    attempts?: number;
    runpodJobId?: string;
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
  runpodCalls = [];
  runpodStatus = {};
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.startsWith(RUNPOD_API_URL)) {
      const path = url.slice(`${RUNPOD_API_URL}/endpoint-1`.length);
      runpodCalls.push({
        method: init.method!,
        path,
        ...(init.body ? { body: JSON.parse(init.body as string) } : {}),
      });
      if (path === "/run") return Response.json({ id: "rp-new", status: "IN_QUEUE" });
      const id = path.split("/").pop()!;
      if (path.startsWith("/status/")) {
        return runpodStatus[id]
          ? Response.json({ id, status: runpodStatus[id] })
          : Response.json({ error: "not found" }, { status: 404 });
      }
      return Response.json({ id, status: "CANCELLED" });
    }
    if (workerDown) throw new Error("connect ECONNREFUSED");
    sent.push(JSON.parse(init.body as string));
    return Response.json({ started: true }, { status: 202 });
  });
});

afterEach(() => {
  env.PROCESSING_HMAC_SECRET = undefined;
  env.MEDIA_WORKER_URL = undefined;
  env.RUNPOD_API_KEY = undefined;
  env.RUNPOD_ENDPOINT_ID = undefined;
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
      queuedInRunpod: 0,
      purgedRanges: 0,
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
      startedAt: ago(SILENCE_LIMIT_MS + MINUTE),
      dispatchedAt: ago(SILENCE_LIMIT_MS + 2 * MINUTE),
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

  it("keeps a running job while the worker says it is alive", async () => {
    const asset = await createAsset();
    const alive = await createJob(asset, {
      status: "RUNNING",
      startedAt: ago(3 * 3600_000),
      heartbeatAt: ago(SILENCE_LIMIT_MS - MINUTE),
    });
    const silent = await createJob(asset, {
      status: "RUNNING",
      startedAt: ago(3 * 3600_000),
      heartbeatAt: ago(SILENCE_LIMIT_MS + MINUTE),
    });

    expect(await sweepProcessingJobs(NOW)).toMatchObject({ retried: 1 });
    expect((await reload(alive.id)).status).toBe("RUNNING");
    expect((await reload(silent.id)).status).toBe("QUEUED");
  });

  it("fails a job whose worker went silent too many times", async () => {
    const asset = await createAsset();
    const stuck = await createJob(asset, {
      status: "RUNNING",
      startedAt: ago(SILENCE_LIMIT_MS + MINUTE),
      attempts: MAX_JOB_ATTEMPTS,
    });
    const busy = await createJob(asset, {
      status: "RUNNING",
      startedAt: ago(SILENCE_LIMIT_MS - MINUTE),
    });

    expect(await sweepProcessingJobs(NOW)).toMatchObject({ failed: 1 });
    expect(await reload(stuck.id)).toMatchObject({
      status: "FAILED",
      error: "Media worker stopped responding",
    });
    expect((await reload(busy.id)).status).toBe("RUNNING");
    expect(sent).toEqual([]);
  });

  it("gives back the money held for jobs whose worker went silent", async () => {
    const asset = await createAsset();
    const retried = await createJob(asset, {
      status: "RUNNING",
      startedAt: ago(SILENCE_LIMIT_MS + MINUTE),
    });
    const failed = await createJob(asset, {
      status: "RUNNING",
      startedAt: ago(SILENCE_LIMIT_MS + MINUTE),
      attempts: MAX_JOB_ATTEMPTS,
    });
    for (const job of [retried, failed]) {
      await reserveJobUsage({ ...job, mediaMs: null });
    }

    expect(await sweepProcessingJobs(NOW)).toMatchObject({ retried: 1, failed: 1 });
    const holds = await prisma.usageHold.findMany({ where: { userId: asset.ownerId } });
    expect(holds.map((hold) => hold.status)).toEqual(["RELEASED", "RELEASED"]);
    expect(await prisma.usageEntry.count()).toBe(0);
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
      startedAt: ago(SILENCE_LIMIT_MS + MINUTE),
    });

    expect(await sweepProcessingJobs(NOW)).toMatchObject({
      cancelled: 0,
      failed: 0,
      retried: 0,
      resent: 0,
    });
    expect((await reload(job.id)).status).toBe("SUCCEEDED");
  });

  describe("with Runpod", () => {
    beforeEach(() => {
      env.MEDIA_WORKER_URL = undefined;
      env.RUNPOD_API_KEY = "runpod-key";
      env.RUNPOD_ENDPOINT_ID = "endpoint-1";
    });

    const proxyJob = (
      asset: { id: string; projectId: string; ownerId: string },
      data: Parameters<typeof createJob>[1] = {},
    ) => createJob(asset, { type: "PROXY", ...data });

    it("does not send a proxy job again while Runpod still holds it", async () => {
      const asset = await createAsset();
      const job = await proxyJob(asset, {
        dispatchedAt: ago(REDISPATCH_AFTER_MS + MINUTE),
        runpodJobId: "rp-1",
      });
      runpodStatus["rp-1"] = "IN_QUEUE";

      expect(await sweepProcessingJobs(NOW)).toMatchObject({
        resent: 0,
        unsent: 0,
        queuedInRunpod: 1,
        purgedRanges: 0,
      });
      expect(runpodCalls).toEqual([{ method: "GET", path: "/status/rp-1" }]);
      expect(await reload(job.id)).toMatchObject({ runpodJobId: "rp-1", dispatchedAt: NOW });
    });

    it("sends a proxy job again once Runpod has lost it", async () => {
      const asset = await createAsset();
      const lost = await proxyJob(asset, {
        dispatchedAt: ago(REDISPATCH_AFTER_MS + MINUTE),
        runpodJobId: "rp-1",
      });
      const failed = await proxyJob(asset, {
        dispatchedAt: ago(REDISPATCH_AFTER_MS + MINUTE),
        runpodJobId: "rp-2",
      });
      runpodStatus["rp-2"] = "FAILED";

      expect(await sweepProcessingJobs(NOW)).toMatchObject({ resent: 2, queuedInRunpod: 0 });
      const runs = runpodCalls.filter((call) => call.path === "/run");
      expect(runs.map((call) => call.body)).toEqual(
        expect.arrayContaining([
          { input: { jobIds: [lost.id] } },
          { input: { jobIds: [failed.id] } },
        ]),
      );
      expect((await reload(lost.id)).runpodJobId).toBe("rp-new");
      expect(sent).toEqual([]);
    });

    it("watches range proxy jobs in Runpod the same way", async () => {
      const asset = await createAsset();
      const held = await createJob(asset, {
        type: "PROXY_RANGE",
        dispatchedAt: ago(REDISPATCH_AFTER_MS + MINUTE),
        runpodJobId: "rp-1",
      });
      const lost = await createJob(asset, {
        type: "PROXY_RANGE",
        dispatchedAt: ago(REDISPATCH_AFTER_MS + MINUTE),
        runpodJobId: "rp-2",
      });
      runpodStatus["rp-1"] = "IN_PROGRESS";

      expect(await sweepProcessingJobs(NOW)).toMatchObject({ resent: 1, queuedInRunpod: 1 });
      const runs = runpodCalls.filter((call) => call.path === "/run");
      expect(runs.map((call) => call.body)).toEqual([{ input: { jobIds: [lost.id] } }]);
      expect((await reload(held.id)).runpodJobId).toBe("rp-1");
      expect(sent).toEqual([]);
    });

    it("keeps waiting when Runpod can't tell the job status", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const asset = await createAsset();
      await proxyJob(asset, {
        dispatchedAt: ago(REDISPATCH_AFTER_MS + MINUTE),
        runpodJobId: "rp-1",
      });
      vi.stubGlobal("fetch", async () => new Response("busy", { status: 503 }));

      expect(await sweepProcessingJobs(NOW)).toMatchObject({ resent: 0, queuedInRunpod: 1 });
    });

    it("stops a silent proxy job in Runpod and sends it again", async () => {
      const asset = await createAsset();
      const job = await proxyJob(asset, {
        status: "RUNNING",
        startedAt: ago(SILENCE_LIMIT_MS + 2 * MINUTE),
        heartbeatAt: ago(SILENCE_LIMIT_MS + MINUTE),
        dispatchedAt: ago(SILENCE_LIMIT_MS + 3 * MINUTE),
        runpodJobId: "rp-1",
        attempts: 1,
      });

      expect(await sweepProcessingJobs(NOW)).toMatchObject({ retried: 1, resent: 1 });
      expect(runpodCalls.map(({ method, path }) => `${method} ${path}`)).toEqual([
        "POST /cancel/rp-1",
        "POST /run",
      ]);
      expect(await reload(job.id)).toMatchObject({ status: "QUEUED", runpodJobId: "rp-new" });
    });

    it("stops Runpod jobs of deleted files", async () => {
      const asset = await createAsset(ago(MINUTE));
      const running = await proxyJob(asset, {
        status: "RUNNING",
        startedAt: ago(MINUTE),
        heartbeatAt: ago(MINUTE),
        runpodJobId: "rp-1",
      });

      expect(await sweepProcessingJobs(NOW)).toMatchObject({ cancelled: 1 });
      expect(runpodCalls).toEqual([{ method: "POST", path: "/cancel/rp-1" }]);
      expect((await reload(running.id)).status).toBe("CANCELLED");
    });

    it("charges the minute a Runpod job of a deleted file had worked", async () => {
      const asset = await createAsset(ago(MINUTE));
      const running = await proxyJob(asset, {
        status: "RUNNING",
        startedAt: ago(MINUTE),
        heartbeatAt: ago(MINUTE),
        runpodJobId: "rp-1",
      });
      await reserveJobUsage({ ...running, mediaMs: null });

      await sweepProcessingJobs(NOW);

      expect(
        await prisma.usageEntry.findFirstOrThrow({ where: { jobId: running.id } }),
      ).toMatchObject({
        costMicroUsd: BigInt(processingCostMicroUsd("RUNPOD_CPU5C_8", 60)),
        units: { seconds: 60, jobStatus: "CANCELLED" },
      });
    });
  });

  it("does nothing while the worker is not set up", async () => {
    env.MEDIA_WORKER_URL = undefined;
    const asset = await createAsset();
    const job = await createJob(asset, { createdAt: ago(QUEUED_LIMIT_MS + MINUTE) });

    expect(await sweepProcessingJobs(NOW)).toEqual({ enabled: false });
    expect((await reload(job.id)).status).toBe("QUEUED");
  });
});
