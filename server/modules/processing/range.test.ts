import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import type { Asset, AssetKind, ProcessingJobStatus } from "@/server/generated/prisma/client";
import { ApiError } from "@/server/http/errors";
import { createProject } from "@/server/modules/projects";
import { createUser, resetDatabase } from "@/test/db";
import { dispatchJobs } from "./dispatch";
import { CLAIM_LINK_TTL_SECONDS } from "./claim";
import { deleteProjectAssetProxyRange, dropProxyRanges, queueProxyRange } from "./index";
import { MAX_PROXY_RANGES, PURGE_MARGIN_MS, purgeProxyRanges, RANGE_PADDING_MS } from "./range";
import { cancelRunpodJob } from "./runpod";

vi.mock("./dispatch", async (original) => ({
  ...(await original<typeof import("./dispatch")>()),
  dispatchJobs: vi.fn(),
}));
vi.mock("./runpod", async (original) => ({
  ...(await original<typeof import("./runpod")>()),
  cancelRunpodJob: vi.fn(),
}));

const dispatched = vi.mocked(dispatchJobs);
const cancelled = vi.mocked(cancelRunpodJob);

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
  { sizeBytes = 0n, runpodJobId = null }: { sizeBytes?: bigint; runpodJobId?: string | null } = {},
) {
  const range = await prisma.assetProxyRange.create({
    data: {
      assetId: asset.id,
      startMs,
      endMs,
      lowKey: ready ? "ready-low.mp4" : null,
      sizeBytes,
    },
  });
  await prisma.processingJob.create({
    data: {
      assetId: asset.id,
      projectId: asset.projectId,
      userId: asset.ownerId,
      type: "PROXY_RANGE",
      status,
      proxyRangeId: range.id,
      runpodJobId,
    },
  });
  return range;
}

async function useSpace(asset: Asset, bytes: bigint) {
  await prisma.asset.update({ where: { id: asset.id }, data: { derivedSizeBytes: bytes } });
  await prisma.project.update({ where: { id: asset.projectId }, data: { sizeBytes: bytes } });
  await prisma.user.update({ where: { id: asset.ownerId }, data: { storageUsedBytes: bytes } });
}

const spaceOf = async (asset: Asset) => ({
  asset: (await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })).derivedSizeBytes,
  project: (await prisma.project.findUniqueOrThrow({ where: { id: asset.projectId } })).sizeBytes,
  user: (await prisma.user.findUniqueOrThrow({ where: { id: asset.ownerId } })).storageUsedBytes,
});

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
    where: { assetId, deletedAt: null },
    orderBy: { startMs: "asc" },
    include: { job: true },
  });

beforeEach(async () => {
  await resetDatabase();
  dispatched.mockReset();
  cancelled.mockReset();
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
      status: "pending",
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
      status: "ready",
      created: false,
    });
    expect(await queueProxyRange(asset, { inMs: 120_000, outMs: 150_000 })).toMatchObject({
      id: running.id,
      status: "pending",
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
    expect(
      await prisma.assetProxyRange.findUniqueOrThrow({ where: { id: failed.id } }),
    ).toMatchObject({ deletedAt: expect.any(Date) });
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

  it("does nothing when full proxies were saved while the request waited", async () => {
    const asset = await createAsset();
    await prisma.asset.update({ where: { id: asset.id }, data: { proxyLowKey: "proxy-low.mp4" } });

    expect(await queueProxyRange(asset, { inMs: 0, outMs: 10_000 })).toBeNull();
    expect(await rangesOf(asset.id)).toEqual([]);
    expect(dispatched).not.toHaveBeenCalled();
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

  it("refuses ranges outside the file, Out not after In, other kinds of files and Runpod being off", async () => {
    const asset = await createAsset({ durationMs: 60_000 });
    expect(await failure(queueProxyRange(asset, { inMs: 70_000, outMs: 80_000 }))).toMatchObject({
      status: 400,
      code: "RANGE_OUTSIDE_FILE",
    });
    expect(await failure(queueProxyRange(asset, { inMs: 20_000, outMs: 20_000 }))).toMatchObject({
      status: 400,
      code: "INVALID_RANGE",
    });
    expect(await failure(queueProxyRange(asset, { inMs: 30_000, outMs: 20_000 }))).toMatchObject({
      status: 400,
      code: "INVALID_RANGE",
    });
    expect(await failure(queueProxyRange(asset, { inMs: 90_000, outMs: 70_000 }))).toMatchObject({
      status: 400,
      code: "INVALID_RANGE",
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

describe("dropProxyRanges", () => {
  it("marks the ranges deleted, cancels their jobs, frees their space and stops them in Runpod", async () => {
    const asset = await createAsset();
    await addRange(asset, 0, 60_000, "SUCCEEDED", true, { sizeBytes: 30n });
    const running = await addRange(asset, 100_000, 200_000, "RUNNING", false, {
      runpodJobId: "runpod-7",
    });
    await addRange(asset, 300_000, 400_000, "SUCCEEDED", false, { runpodJobId: "runpod-8" });
    await useSpace(asset, 50n);

    expect(await dropProxyRanges(asset)).toHaveLength(3);

    expect(await rangesOf(asset.id)).toEqual([]);
    expect(
      await prisma.processingJob.findUniqueOrThrow({ where: { proxyRangeId: running.id } }),
    ).toMatchObject({ status: "CANCELLED" });
    expect(await spaceOf(asset)).toEqual({ asset: 20n, project: 20n, user: 20n });
    expect(await dropProxyRanges(asset)).toEqual([]);
    expect(await spaceOf(asset)).toEqual({ asset: 20n, project: 20n, user: 20n });
    expect(cancelled).toHaveBeenCalledExactlyOnceWith("runpod-7");
  });

  it("leaves the space alone when the file itself is already deleted", async () => {
    const asset = await createAsset();
    await addRange(asset, 0, 60_000, "SUCCEEDED", true, { sizeBytes: 30n });
    await useSpace(asset, 30n);
    await prisma.asset.update({ where: { id: asset.id }, data: { deletedAt: new Date() } });

    expect(await dropProxyRanges(asset)).toHaveLength(1);
    expect(await spaceOf(asset)).toEqual({ asset: 30n, project: 30n, user: 30n });
  });
});

describe("deleteProjectAssetProxyRange", () => {
  it("deletes one range and keeps the others", async () => {
    const asset = await createAsset();
    const kept = await addRange(asset, 0, 60_000, "SUCCEEDED", true, { sizeBytes: 20n });
    const removed = await addRange(asset, 100_000, 200_000, "SUCCEEDED", true, {
      sizeBytes: 30n,
    });
    await useSpace(asset, 50n);

    await deleteProjectAssetProxyRange(asset.ownerId, asset.projectId, asset.id, removed.id);

    expect((await rangesOf(asset.id)).map((range) => range.id)).toEqual([kept.id]);
    expect(await spaceOf(asset)).toEqual({ asset: 20n, project: 20n, user: 20n });
  });

  it("answers 404 for unknown ranges, ranges of other files and other people's files", async () => {
    const asset = await createAsset();
    const other = await createAsset();
    const range = await addRange(asset, 0, 60_000, "SUCCEEDED", true);
    const remove = (userId: string, target: Asset, rangeId: string) =>
      failure(deleteProjectAssetProxyRange(userId, target.projectId, target.id, rangeId));

    expect(await remove(asset.ownerId, asset, "missing")).toMatchObject({ status: 404 });
    expect(await remove(other.ownerId, other, range.id)).toMatchObject({ status: 404 });
    expect(await remove(other.ownerId, asset, range.id)).toMatchObject({ status: 404 });
    expect(await rangesOf(asset.id)).toHaveLength(1);
  });
});

describe("purgeProxyRanges", () => {
  it("removes deleted ranges once the worker's upload links have run out", async () => {
    const asset = await createAsset();
    const kept = await addRange(asset, 0, 60_000, "SUCCEEDED", true);
    const dropped = await addRange(asset, 100_000, 200_000, "RUNNING");
    await dropProxyRanges(asset, [dropped.id]);
    const deletedAt = (
      await prisma.assetProxyRange.findUniqueOrThrow({ where: { id: dropped.id } })
    ).deletedAt!;
    const limit = CLAIM_LINK_TTL_SECONDS * 1000 + PURGE_MARGIN_MS;

    expect(await purgeProxyRanges(new Date(deletedAt.getTime() + limit - 1000))).toBe(0);
    expect(await prisma.assetProxyRange.count({ where: { id: dropped.id } })).toBe(1);

    expect(await purgeProxyRanges(new Date(deletedAt.getTime() + limit + 1000))).toBe(1);
    expect(await prisma.assetProxyRange.count({ where: { id: dropped.id } })).toBe(0);
    expect(await prisma.processingJob.count({ where: { proxyRangeId: dropped.id } })).toBe(0);
    expect((await rangesOf(asset.id)).map((range) => range.id)).toEqual([kept.id]);
  });
});
