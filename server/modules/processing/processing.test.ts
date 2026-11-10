import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import type { AssetKind } from "@/server/generated/prisma/client";
import { createProject } from "@/server/modules/projects";
import { completeUpload, presignUpload } from "@/server/modules/uploads";
import { deleteObjects } from "@/server/storage";
import { createUser, resetDatabase } from "@/test/db";
import { mediaFile } from "@/test/media";
import { dispatchJobs } from "./dispatch";
import {
  assetsProcessing,
  processingJobTypes,
  processingState,
  queueAssetProcessing,
  reprocessProjectAsset,
  requestProjectAssetProxies,
} from "./index";

vi.mock("./dispatch", async (original) => ({
  ...(await original<typeof import("./dispatch")>()),
  dispatchJobs: vi.fn(),
}));

const dispatched = vi.mocked(dispatchJobs);
const uploaded: string[] = [];

async function createAsset(kind: AssetKind) {
  const user = await createUser();
  const project = await createProject(user.id, "Promo");
  return prisma.asset.create({
    data: {
      projectId: project.id,
      ownerId: user.id,
      uploadedById: user.id,
      kind,
      originalName: "file",
      mimeType: "application/octet-stream",
      sizeBytes: 1n,
      sourceKey: "unused",
      status: "READY",
    },
  });
}

async function upload(filename: string, type: string, format: "mp4" | "mp3" | "png") {
  const user = await createUser();
  const project = await createProject(user.id, "Promo");
  const bytes = mediaFile(format, 200);
  const presigned = await presignUpload(user.id, {
    filename,
    mimeType: type,
    fileSize: bytes.length,
    targetType: "editor-asset",
    targetId: project.id,
  });
  uploaded.push(presigned.r2Key);
  if (presigned.multipart) throw new Error("Expected a single upload");
  const put = await fetch(presigned.presignedUrl, {
    method: "PUT",
    body: bytes,
    headers: { "content-type": type },
  });
  expect(put.status).toBe(200);
  const completed = await completeUpload(user.id, { uploadId: presigned.uploadId });
  return { ...completed, userId: user.id, projectId: project.id };
}

const jobsOf = (assetId: string) =>
  prisma.processingJob.findMany({ where: { assetId }, orderBy: { type: "asc" } });

beforeEach(async () => {
  await resetDatabase();
  dispatched.mockReset();
});

afterEach(() => {
  env.PROCESSING_HMAC_SECRET = undefined;
  env.RUNPOD_API_KEY = undefined;
  env.RUNPOD_ENDPOINT_ID = undefined;
});

const useRunpod = () => {
  env.PROCESSING_HMAC_SECRET = "processing-secret-for-tests-0123456789";
  env.RUNPOD_API_KEY = "runpod-key";
  env.RUNPOD_ENDPOINT_ID = "endpoint-1";
};

afterAll(async () => {
  await deleteObjects(uploaded);
  await prisma.$disconnect();
});

describe("processingJobTypes", () => {
  it("makes thumbnails and a waveform for video, a waveform for audio and nothing for images", () => {
    expect(processingJobTypes("VIDEO")).toEqual(["THUMBNAIL", "WAVEFORM"]);
    expect(processingJobTypes("AUDIO")).toEqual(["WAVEFORM"]);
    expect(processingJobTypes("IMAGE")).toEqual([]);
  });

  it("also makes proxies of a video once Runpod is set up", () => {
    useRunpod();
    expect(processingJobTypes("VIDEO")).toEqual(["THUMBNAIL", "WAVEFORM", "PROXY"]);
    expect(processingJobTypes("AUDIO")).toEqual(["WAVEFORM"]);
  });
});

describe("queueAssetProcessing", () => {
  it("queues the jobs of a video and sends them to the worker", async () => {
    const asset = await createAsset("VIDEO");

    const jobs = await queueAssetProcessing(asset);

    expect(await jobsOf(asset.id)).toEqual([
      expect.objectContaining({
        type: "THUMBNAIL",
        status: "QUEUED",
        projectId: asset.projectId,
        userId: asset.ownerId,
        attempts: 0,
      }),
      expect.objectContaining({ type: "WAVEFORM", status: "QUEUED" }),
    ]);
    expect(dispatched).toHaveBeenCalledExactlyOnceWith(jobs);
    expect(jobs.map((job) => job.type).sort()).toEqual(["THUMBNAIL", "WAVEFORM"]);
  });

  it("queues only a waveform for audio and nothing for an image", async () => {
    const audio = await createAsset("AUDIO");
    const image = await createAsset("IMAGE");

    await queueAssetProcessing(audio);
    expect(await queueAssetProcessing(image)).toEqual([]);

    expect((await jobsOf(audio.id)).map((job) => job.type)).toEqual(["WAVEFORM"]);
    expect(await jobsOf(image.id)).toEqual([]);
    expect(dispatched).toHaveBeenCalledOnce();
  });

  it("does not queue a job that is already queued or running", async () => {
    const asset = await createAsset("VIDEO");
    await queueAssetProcessing(asset);
    await prisma.processingJob.updateMany({
      where: { assetId: asset.id, type: "THUMBNAIL" },
      data: { status: "RUNNING" },
    });

    expect(await queueAssetProcessing(asset)).toEqual([]);
    expect(await jobsOf(asset.id)).toHaveLength(2);
    expect(dispatched).toHaveBeenCalledTimes(2);
    expect(dispatched).toHaveBeenLastCalledWith([
      expect.objectContaining({ assetId: asset.id, type: "WAVEFORM" }),
    ]);
  });

  it("sends a job that is still waiting again and notes when", async () => {
    const asset = await createAsset("AUDIO");
    const [job] = await queueAssetProcessing(asset);
    const long = new Date(Date.now() - 3600_000);
    await prisma.processingJob.update({ where: { id: job.id }, data: { dispatchedAt: long } });

    expect(await queueAssetProcessing(asset)).toEqual([]);

    expect(dispatched).toHaveBeenLastCalledWith([job]);
    const [again] = await jobsOf(asset.id);
    expect(again.dispatchedAt.getTime()).toBeGreaterThan(long.getTime());
  });

  it("queues a job again once the previous one has finished", async () => {
    const asset = await createAsset("VIDEO");
    await queueAssetProcessing(asset);
    await prisma.processingJob.updateMany({
      where: { assetId: asset.id, type: "WAVEFORM" },
      data: { status: "FAILED", error: "ffmpeg failed" },
    });

    const again = await queueAssetProcessing(asset);

    expect(again.map((job) => job.type)).toEqual(["WAVEFORM"]);
    expect((await jobsOf(asset.id)).map((job) => `${job.type}:${job.status}`).sort()).toEqual([
      "THUMBNAIL:QUEUED",
      "WAVEFORM:FAILED",
      "WAVEFORM:QUEUED",
    ]);
  });

  it("does not send again a proxy job Runpod already holds", async () => {
    useRunpod();
    const asset = await createAsset("VIDEO");
    const jobs = await queueAssetProcessing(asset);
    await prisma.processingJob.updateMany({
      where: { assetId: asset.id, type: "PROXY" },
      data: { runpodJobId: "runpod-1" },
    });

    await queueAssetProcessing(asset);

    expect(dispatched).toHaveBeenLastCalledWith(
      jobs.filter((job) => job.type !== "PROXY").map((job) => expect.objectContaining(job)),
    );
  });

  it("queues each job once when called at the same time", async () => {
    const asset = await createAsset("VIDEO");

    await Promise.all([queueAssetProcessing(asset), queueAssetProcessing(asset)]);

    expect(await jobsOf(asset.id)).toHaveLength(2);
  });
});

describe("completeUpload", () => {
  it("queues processing of an uploaded video", async () => {
    const clip = await upload("Clip.mp4", "video/mp4", "mp4");

    expect((await jobsOf(clip.fileId)).map((job) => job.type)).toEqual(["THUMBNAIL", "WAVEFORM"]);
    expect(dispatched).toHaveBeenCalledOnce();
  });

  it("queues no processing for an uploaded image", async () => {
    const logo = await upload("Logo.png", "image/png", "png");

    expect(await jobsOf(logo.fileId)).toEqual([]);
    expect(dispatched).not.toHaveBeenCalled();
  });

  it("completes the upload even when the jobs cannot be sent", async () => {
    dispatched.mockRejectedValueOnce(new Error("worker is down"));
    vi.spyOn(console, "error").mockImplementationOnce(() => {});

    const song = await upload("Song.mp3", "audio/mpeg", "mp3");

    expect(song.filename).toBe("Song.mp3");
    const asset = await prisma.asset.findUniqueOrThrow({ where: { id: song.fileId } });
    expect(asset.status).toBe("READY");
    expect((await jobsOf(song.fileId)).map((job) => job.type)).toEqual(["WAVEFORM"]);
  });
});

describe("processingState", () => {
  it("is pending while a job runs, failed after a failed job and done otherwise", () => {
    expect(processingState("VIDEO", [])).toBe("done");
    expect(processingState("IMAGE", [])).toBe("done");
    expect(
      processingState("VIDEO", [
        { type: "THUMBNAIL", status: "SUCCEEDED" },
        { type: "WAVEFORM", status: "RUNNING" },
      ]),
    ).toBe("pending");
    expect(
      processingState("VIDEO", [
        { type: "THUMBNAIL", status: "FAILED" },
        { type: "WAVEFORM", status: "QUEUED" },
      ]),
    ).toBe("pending");
    expect(
      processingState("VIDEO", [
        { type: "THUMBNAIL", status: "SUCCEEDED" },
        { type: "WAVEFORM", status: "FAILED" },
      ]),
    ).toBe("failed");
    expect(processingState("AUDIO", [{ type: "WAVEFORM", status: "CANCELLED" }])).toBe("failed");
    expect(
      processingState("VIDEO", [
        { type: "THUMBNAIL", status: "SUCCEEDED" },
        { type: "WAVEFORM", status: "SUCCEEDED" },
      ]),
    ).toBe("done");
  });

  it("ignores jobs the file kind does not need", () => {
    expect(processingState("AUDIO", [{ type: "THUMBNAIL", status: "FAILED" }])).toBe("done");
  });

  it("waits for proxies and treats a long file left for later as done", () => {
    useRunpod();
    const others = [
      { type: "THUMBNAIL" as const, status: "SUCCEEDED" as const },
      { type: "WAVEFORM" as const, status: "SUCCEEDED" as const },
    ];
    expect(processingState("VIDEO", [...others, { type: "PROXY", status: "RUNNING" }])).toBe(
      "pending",
    );
    expect(processingState("VIDEO", [...others, { type: "PROXY", status: "DEFERRED" }])).toBe(
      "done",
    );
    expect(processingState("VIDEO", [...others, { type: "PROXY", status: "FAILED" }])).toBe(
      "failed",
    );
  });
});

describe("assetsProcessing", () => {
  it("waits while a range of the file is being made, but not for failed ranges", async () => {
    useRunpod();
    const video = await createAsset("VIDEO");
    const range = await prisma.assetProxyRange.create({
      data: { assetId: video.id, startMs: 0, endMs: 60_000 },
    });
    const job = await prisma.processingJob.create({
      data: {
        assetId: video.id,
        projectId: video.projectId,
        userId: video.ownerId,
        type: "PROXY_RANGE",
        status: "RUNNING",
        proxyRangeId: range.id,
      },
    });
    const later = await prisma.assetProxyRange.create({
      data: { assetId: video.id, startMs: 100_000, endMs: 160_000, lowKey: "range-low.mp4" },
    });
    await prisma.processingJob.create({
      data: {
        assetId: video.id,
        projectId: video.projectId,
        userId: video.ownerId,
        type: "PROXY_RANGE",
        status: "SUCCEEDED",
        proxyRangeId: later.id,
      },
    });

    expect((await assetsProcessing([video])).get(video.id)).toBe("pending");
    await prisma.processingJob.update({ where: { id: job.id }, data: { status: "FAILED" } });
    expect((await assetsProcessing([video])).get(video.id)).toBe("done");
  });

  it("looks only at the latest job of each type", async () => {
    const video = await createAsset("VIDEO");
    const image = await createAsset("IMAGE");
    await queueAssetProcessing(video);
    await prisma.processingJob.updateMany({
      where: { assetId: video.id },
      data: { status: "FAILED", error: "ffmpeg failed" },
    });

    expect(await assetsProcessing([video, image])).toEqual(
      new Map([
        [video.id, "failed"],
        [image.id, "done"],
      ]),
    );

    await queueAssetProcessing(video);
    expect((await assetsProcessing([video])).get(video.id)).toBe("pending");

    await prisma.processingJob.updateMany({
      where: { assetId: video.id, status: "QUEUED" },
      data: { status: "SUCCEEDED" },
    });
    expect((await assetsProcessing([video])).get(video.id)).toBe("done");
  });
});

describe("reprocessProjectAsset", () => {
  it("queues the jobs whose result is missing", async () => {
    const asset = await createAsset("VIDEO");
    await prisma.asset.update({
      where: { id: asset.id },
      data: { thumbKey: "thumb.jpg", posterKey: "poster.jpg" },
    });

    const result = await reprocessProjectAsset(asset.ownerId, asset.projectId, asset.id);

    expect(result).toEqual({ id: asset.id, processing: "pending" });
    expect((await jobsOf(asset.id)).map((job) => job.type)).toEqual(["WAVEFORM"]);
    expect(dispatched).toHaveBeenCalledOnce();
  });

  it("makes thumbnails again for a video that has a strip but no poster", async () => {
    const asset = await createAsset("VIDEO");
    await prisma.asset.update({
      where: { id: asset.id },
      data: { thumbKey: "thumb.jpg", waveformKey: "waveform.pek" },
    });

    await reprocessProjectAsset(asset.ownerId, asset.projectId, asset.id);

    expect((await jobsOf(asset.id)).map((job) => job.type)).toEqual(["THUMBNAIL"]);
  });

  it("sends a job stuck in the queue to the worker again", async () => {
    const asset = await createAsset("VIDEO");
    const jobs = await queueAssetProcessing(asset);
    dispatched.mockClear();

    const result = await reprocessProjectAsset(asset.ownerId, asset.projectId, asset.id);

    expect(result.processing).toBe("pending");
    expect(await jobsOf(asset.id)).toHaveLength(2);
    expect(dispatched).toHaveBeenCalledOnce();
    expect(dispatched.mock.calls[0][0].map((job) => job.id).sort()).toEqual(
      jobs.map((job) => job.id).sort(),
    );
  });

  it("queues a failed job again but never duplicates an active one", async () => {
    const asset = await createAsset("VIDEO");
    await queueAssetProcessing(asset);
    await prisma.processingJob.updateMany({
      where: { assetId: asset.id, type: "THUMBNAIL" },
      data: { status: "FAILED", error: "ffmpeg failed" },
    });

    await reprocessProjectAsset(asset.ownerId, asset.projectId, asset.id);
    await reprocessProjectAsset(asset.ownerId, asset.projectId, asset.id);

    expect((await jobsOf(asset.id)).map((job) => `${job.type}:${job.status}`).sort()).toEqual([
      "THUMBNAIL:FAILED",
      "THUMBNAIL:QUEUED",
      "WAVEFORM:QUEUED",
    ]);
  });

  it("queues proxies again only when a video has neither proxies nor a known length", async () => {
    useRunpod();
    const fresh = await createAsset("VIDEO");
    const deferred = await createAsset("VIDEO");
    const done = await createAsset("VIDEO");
    const finished = {
      thumbKey: "thumb.jpg",
      posterKey: "poster.jpg",
      waveformKey: "waveform.pek",
    };
    await prisma.asset.update({ where: { id: fresh.id }, data: finished });
    await prisma.asset.update({
      where: { id: deferred.id },
      data: { ...finished, durationMs: 3_600_000 },
    });
    await prisma.asset.update({
      where: { id: done.id },
      data: { ...finished, proxyLowKey: "proxy-low.mp4" },
    });

    for (const asset of [fresh, deferred, done]) {
      await reprocessProjectAsset(asset.ownerId, asset.projectId, asset.id);
    }

    expect((await jobsOf(fresh.id)).map((job) => job.type)).toEqual(["PROXY"]);
    expect(await jobsOf(deferred.id)).toEqual([]);
    expect(await jobsOf(done.id)).toEqual([]);
  });

  it("queues nothing when every result is there", async () => {
    const asset = await createAsset("AUDIO");
    await prisma.asset.update({ where: { id: asset.id }, data: { waveformKey: "waveform.pek" } });
    const image = await createAsset("IMAGE");

    expect(await reprocessProjectAsset(asset.ownerId, asset.projectId, asset.id)).toEqual({
      id: asset.id,
      processing: "done",
    });
    expect(await reprocessProjectAsset(image.ownerId, image.projectId, image.id)).toEqual({
      id: image.id,
      processing: "done",
    });
    expect(dispatched).not.toHaveBeenCalled();
  });

  it("answers 404 for other people's, deleted and unfinished files", async () => {
    const asset = await createAsset("VIDEO");
    const other = await createUser();
    await expect(reprocessProjectAsset(other.id, asset.projectId, asset.id)).rejects.toMatchObject({
      status: 404,
    });

    await prisma.asset.update({ where: { id: asset.id }, data: { status: "UPLOADING" } });
    await expect(
      reprocessProjectAsset(asset.ownerId, asset.projectId, asset.id),
    ).rejects.toMatchObject({ status: 404 });

    await prisma.asset.update({
      where: { id: asset.id },
      data: { status: "READY", deletedAt: new Date() },
    });
    await expect(
      reprocessProjectAsset(asset.ownerId, asset.projectId, asset.id),
    ).rejects.toMatchObject({ status: 404 });
    expect(await jobsOf(asset.id)).toEqual([]);
  });
});

describe("requestProjectAssetProxies", () => {
  const full = { mode: "full" };

  it("queues full proxies of a long video left for later", async () => {
    useRunpod();
    const asset = await createAsset("VIDEO");
    await prisma.asset.update({ where: { id: asset.id }, data: { durationMs: 3_600_000 } });
    await prisma.processingJob.create({
      data: {
        assetId: asset.id,
        projectId: asset.projectId,
        userId: asset.ownerId,
        type: "PROXY",
        status: "DEFERRED",
      },
    });

    expect(
      await requestProjectAssetProxies(asset.ownerId, asset.projectId, asset.id, full),
    ).toEqual({ asset: { id: asset.id, processing: "pending" } });

    const jobs = await prisma.processingJob.findMany({
      where: { assetId: asset.id, status: "QUEUED" },
    });
    expect(jobs).toEqual([expect.objectContaining({ type: "PROXY", full: true })]);
    expect(dispatched).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ id: jobs[0].id, type: "PROXY" }),
    ]);
  });

  it("makes a proxy job still waiting full instead of adding another", async () => {
    useRunpod();
    const asset = await createAsset("VIDEO");
    await queueAssetProcessing(asset, ["PROXY"]);
    await prisma.processingJob.updateMany({
      where: { assetId: asset.id },
      data: { runpodJobId: "runpod-1" },
    });

    await requestProjectAssetProxies(asset.ownerId, asset.projectId, asset.id, full);

    expect(await jobsOf(asset.id)).toEqual([
      expect.objectContaining({ type: "PROXY", status: "QUEUED", full: true }),
    ]);
    expect(dispatched).toHaveBeenCalledOnce();
  });

  it("queues nothing when the video already has proxies", async () => {
    useRunpod();
    const asset = await createAsset("VIDEO");
    await prisma.asset.update({ where: { id: asset.id }, data: { proxyLowKey: "proxy-low.mp4" } });

    expect(
      await requestProjectAssetProxies(asset.ownerId, asset.projectId, asset.id, full),
    ).toEqual({ asset: { id: asset.id, processing: "done" } });
    expect(await jobsOf(asset.id)).toEqual([]);
  });

  it("queues a range and answers with it", async () => {
    useRunpod();
    const asset = await createAsset("VIDEO");
    await prisma.asset.update({ where: { id: asset.id }, data: { durationMs: 3_600_000 } });
    const range = { mode: "range", inMs: 600_000, outMs: 780_000 };

    const first = await requestProjectAssetProxies(asset.ownerId, asset.projectId, asset.id, range);
    expect(first).toEqual({
      asset: { id: asset.id, processing: "pending" },
      proxyRange: { id: expect.any(String), startMs: 595_000, endMs: 785_000, status: "pending" },
    });
    expect(
      await requestProjectAssetProxies(asset.ownerId, asset.projectId, asset.id, range),
    ).toEqual(first);
    expect(await jobsOf(asset.id)).toEqual([
      expect.objectContaining({ type: "PROXY_RANGE", status: "QUEUED" }),
    ]);
    expect(dispatched).toHaveBeenCalledOnce();
  });

  it("answers without a range when the video already has full proxies", async () => {
    useRunpod();
    const asset = await createAsset("VIDEO");
    await prisma.asset.update({ where: { id: asset.id }, data: { proxyLowKey: "proxy-low.mp4" } });

    expect(
      await requestProjectAssetProxies(asset.ownerId, asset.projectId, asset.id, {
        mode: "range",
        inMs: 0,
        outMs: 10_000,
      }),
    ).toEqual({ asset: { id: asset.id, processing: "done" }, proxyRange: null });
    expect(await jobsOf(asset.id)).toEqual([]);
  });

  it("refuses files that are not videos, other modes and servers without Runpod", async () => {
    const video = await createAsset("VIDEO");
    const audio = await createAsset("AUDIO");
    const request = (asset: typeof video, input: unknown) =>
      requestProjectAssetProxies(asset.ownerId, asset.projectId, asset.id, input);

    await expect(request(video, full)).rejects.toMatchObject({
      status: 409,
      details: { code: "SERVER_PROXIES_OFF" },
    });
    useRunpod();
    await expect(request(audio, full)).rejects.toMatchObject({
      status: 400,
      details: { code: "NOT_A_VIDEO" },
    });
    await expect(request(video, {})).rejects.toBeInstanceOf(ZodError);
    await expect(request(video, { mode: "range" })).rejects.toBeInstanceOf(ZodError);
    await expect(request(video, { mode: "range", inMs: -1, outMs: 10 })).rejects.toBeInstanceOf(
      ZodError,
    );
    await expect(request(video, { mode: "range", inMs: 0.5, outMs: 10 })).rejects.toBeInstanceOf(
      ZodError,
    );
    await expect(request(audio, { mode: "range", inMs: 0, outMs: 10_000 })).rejects.toMatchObject({
      status: 400,
      details: { code: "NOT_A_VIDEO" },
    });
    expect(await jobsOf(video.id)).toEqual([]);
  });

  it("answers 404 for other people's, deleted and unfinished files", async () => {
    useRunpod();
    const asset = await createAsset("VIDEO");
    const other = await createUser();
    await expect(
      requestProjectAssetProxies(other.id, asset.projectId, asset.id, full),
    ).rejects.toMatchObject({ status: 404 });

    await prisma.asset.update({ where: { id: asset.id }, data: { status: "UPLOADING" } });
    await expect(
      requestProjectAssetProxies(asset.ownerId, asset.projectId, asset.id, full),
    ).rejects.toMatchObject({ status: 404 });

    await prisma.asset.update({
      where: { id: asset.id },
      data: { status: "READY", deletedAt: new Date() },
    });
    await expect(
      requestProjectAssetProxies(asset.ownerId, asset.projectId, asset.id, full),
    ).rejects.toMatchObject({ status: 404 });
    expect(await jobsOf(asset.id)).toEqual([]);
  });
});
