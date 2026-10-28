import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import type { Asset, AssetKind, ProcessingJobStatus } from "@/server/generated/prisma/client";
import { ApiError } from "@/server/http/errors";
import { createProject } from "@/server/modules/projects";
import { createUser, resetDatabase } from "@/test/db";
import { dispatchJobs } from "./dispatch";
import { queueProxyRange } from "./index";
import { MAX_PROXY_RANGES, RANGE_PADDING_MS } from "./range";

vi.mock("./dispatch", () => ({ dispatchJobs: vi.fn() }));

const dispatched = vi.mocked(dispatchJobs);

async function createAsset(data: Partial<Asset> & { kind?: AssetKind } = {}) {
  const user = await createUser();
  const project = await createProject(user.id, "Promo");
  return prisma.asset.create({
    data: {
      projectId: project.id,
      ownerId: user.id,
      uploadedById: user.id,
      kind: "VIDEO",
      originalName: "Interview.mov",
      mimeType: "video/quicktime",
      sizeBytes: 1n,
      sourceKey: "unused",
      status: "READY",
      durationMs: 14_400_000,
      ...data,
    },
  });
}

async function addRange(
  asset: Asset,
  startMs: number,
  endMs: number,
  status: ProcessingJobStatus,
  ready = false,
) {
  const range = await prisma.assetProxyRange.create({
    data: { assetId: asset.id, startMs, endMs, lowKey: ready ? "ready-low.mp4" : null },
  });
  await prisma.processingJob.create({
    data: {
      assetId: asset.id,
      projectId: asset.projectId,
      userId: asset.ownerId,
      type: "PROXY_RANGE",
      status,
      proxyRangeId: range.id,
    },
  });
  return range;
}

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (err) {
    if (err instanceof ApiError) return { status: err.status, ...err.details };
    throw err;
  }
  throw new Error("Expected the call to fail");
}

const rangesOf = (assetId: string) =>
  prisma.assetProxyRange.findMany({
    where: { assetId },
    orderBy: { startMs: "asc" },
    include: { job: true },
  });

beforeEach(async () => {
  await resetDatabase();
  dispatched.mockReset();
  env.PROCESSING_HMAC_SECRET = "processing-secret-for-tests-0123456789";
  env.RUNPOD_API_KEY = "runpod-key";
  env.RUNPOD_ENDPOINT_ID = "endpoint-1";
});

afterEach(() => {
  env.PROCESSING_HMAC_SECRET = undefined;
  env.RUNPOD_API_KEY = undefined;
  env.RUNPOD_ENDPOINT_ID = undefined;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("queueProxyRange", () => {
  it("adds five seconds on each side and sends one range job to Runpod", async () => {
    const asset = await createAsset();

    const range = await queueProxyRange(asset, { inMs: 6_240_000, outMs: 6_420_000 });

    expect(range).toEqual({
      id: expect.any(String),
      startMs: 6_240_000 - RANGE_PADDING_MS,
      endMs: 6_420_000 + RANGE_PADDING_MS,
      created: true,
    });
    const [saved] = await rangesOf(asset.id);
    expect(saved).toMatchObject({
      startMs: 6_235_000,
      endMs: 6_425_000,
      sizeBytes: 0n,
      job: { type: "PROXY_RANGE", status: "QUEUED", userId: asset.ownerId },
    });
    expect(dispatched).toHaveBeenCalledWith([
      { id: saved.job!.id, assetId: asset.id, type: "PROXY_RANGE" },
    ]);
  });

  it("keeps the range inside the file", async () => {
    const asset = await createAsset({ durationMs: 60_000 });

    expect(await queueProxyRange(asset, { inMs: 2_000, outMs: 58_000 })).toMatchObject({
      startMs: 0,
      endMs: 60_000,
    });
    const unknownLength = await createAsset({ durationMs: null });
    expect(await queueProxyRange(unknownLength, { inMs: 0, outMs: 10_000 })).toMatchObject({
      startMs: 0,
      endMs: 15_000,
    });
  });

  it("returns a ready or running range that already covers the request", async () => {
    const asset = await createAsset();
    const ready = await addRange(asset, 0, 60_000, "SUCCEEDED", true);
    const running = await addRange(asset, 100_000, 200_000, "RUNNING");

    expect(await queueProxyRange(asset, { inMs: 10_000, outMs: 50_000 })).toEqual({
      id: ready.id,
      startMs: 0,
      endMs: 60_000,
      created: false,
    });
    expect(await queueProxyRange(asset, { inMs: 120_000, outMs: 150_000 })).toMatchObject({
      id: running.id,
      created: false,
    });
    expect(await rangesOf(asset.id)).toHaveLength(2);
    expect(dispatched).not.toHaveBeenCalled();
  });

  it("makes a new range when the request reaches past the ones it overlaps", async () => {
    const asset = await createAsset();
    await addRange(asset, 0, 60_000, "SUCCEEDED", true);

    expect(await queueProxyRange(asset, { inMs: 50_000, outMs: 90_000 })).toMatchObject({
      startMs: 45_000,
      endMs: 95_000,
      created: true,
    });
    expect(await rangesOf(asset.id)).toHaveLength(2);
  });

  it("drops failed ranges and makes the request again", async () => {
    const asset = await createAsset();
    const failed = await addRange(asset, 5_000, 25_000, "FAILED");

    const range = await queueProxyRange(asset, { inMs: 10_000, outMs: 20_000 });

    expect(range).toMatchObject({ created: true });
    const saved = await rangesOf(asset.id);
    expect(saved.map((row) => row.id)).toEqual([range!.id]);
    expect(saved.map((row) => row.id)).not.toContain(failed.id);
    expect(await prisma.processingJob.count({ where: { proxyRangeId: failed.id } })).toBe(0);
  });

  it(`allows at most ${MAX_PROXY_RANGES} ranges per file`, async () => {
    const asset = await createAsset();
    for (let i = 0; i < MAX_PROXY_RANGES; i++) {
      await addRange(asset, i * 100_000, i * 100_000 + 20_000, "SUCCEEDED", true);
    }

    expect(
      await failure(queueProxyRange(asset, { inMs: 3_000_000, outMs: 3_100_000 })),
    ).toMatchObject({ status: 409, code: "TOO_MANY_PROXY_RANGES", max: MAX_PROXY_RANGES });
    expect(await queueProxyRange(asset, { inMs: 5_000, outMs: 15_000 })).toMatchObject({
      created: false,
    });
  });

  it("does nothing once the file has full proxies", async () => {
    const asset = await createAsset({ proxyLowKey: "proxy-low.mp4" });

    expect(await queueProxyRange(asset, { inMs: 0, outMs: 10_000 })).toBeNull();
    expect(await rangesOf(asset.id)).toEqual([]);
  });

  it("makes one range when two requests come at the same time", async () => {
    const asset = await createAsset();

    const [first, second] = await Promise.all([
      queueProxyRange(asset, { inMs: 10_000, outMs: 20_000 }),
      queueProxyRange(asset, { inMs: 10_000, outMs: 20_000 }),
    ]);

    expect(first!.id).toBe(second!.id);
    expect([first!.created, second!.created].sort()).toEqual([false, true]);
    expect(await rangesOf(asset.id)).toHaveLength(1);
  });

  it("refuses ranges outside the file, other kinds of files and Runpod being off", async () => {
    const asset = await createAsset({ durationMs: 60_000 });
    expect(await failure(queueProxyRange(asset, { inMs: 70_000, outMs: 80_000 }))).toMatchObject({
      status: 400,
      code: "RANGE_OUTSIDE_FILE",
    });
    expect(await failure(queueProxyRange(asset, { inMs: 20_000, outMs: 20_000 }))).toMatchObject({
      status: 400,
      code: "RANGE_OUTSIDE_FILE",
    });

    const audio = await createAsset({ kind: "AUDIO" });
    expect(await failure(queueProxyRange(audio, { inMs: 0, outMs: 10_000 }))).toMatchObject({
      status: 400,
      code: "NOT_A_VIDEO",
    });

    env.RUNPOD_API_KEY = undefined;
    expect(await failure(queueProxyRange(asset, { inMs: 0, outMs: 10_000 }))).toMatchObject({
      status: 409,
      code: "SERVER_PROXIES_OFF",
    });
    expect(await rangesOf(asset.id)).toEqual([]);
  });
});
