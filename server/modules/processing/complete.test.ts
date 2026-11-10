import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { prisma } from "@/server/db";
import type { AssetKind, ProcessingJobType } from "@/server/generated/prisma/client";
import { ApiError } from "@/server/http/errors";
import { deleteProjectAsset } from "@/server/modules/assets";
import { assetFileKeys, PROXY_FILES, proxyRangeKey } from "@/server/modules/assets/derived";
import { toEditorAssetDTO } from "@/server/modules/assets/editor-dto";
import { createProject } from "@/server/modules/projects";
import { assetDerivedKey, deleteObjects, headObject, presignPut } from "@/server/storage";
import { createUser, resetDatabase } from "@/test/db";
import { MAX_JOB_ATTEMPTS } from "./complete";
import { CLAIM_LINK_TTL_SECONDS } from "./claim";
import { completeProcessingJob, processingOutputKey } from "./index";
import { PURGE_MARGIN_MS, purgeProxyRanges } from "./range";
import { signProcessingRequest, verifyProcessingRequest } from "./signature";

vi.mock("./dispatch", async (original) => ({
  ...(await original<typeof import("./dispatch")>()),
  dispatchJobs: vi.fn(),
}));

const written: string[] = [];

async function createJob(type: ProcessingJobType, kind: AssetKind = "VIDEO") {
  const user = await createUser();
  const project = await createProject(user.id, "Promo");
  const asset = await prisma.asset.create({
    data: {
      projectId: project.id,
      ownerId: user.id,
      uploadedById: user.id,
      kind,
      originalName: "Clip.mp4",
      mimeType: "video/mp4",
      sizeBytes: 0n,
      sourceKey: `u/${user.id}/p/${project.id}/assets/source.mp4`,
      status: "READY",
    },
  });
  const job = await prisma.processingJob.create({
    data: { assetId: asset.id, projectId: project.id, userId: user.id, type },
  });
  return { user, project, asset, job };
}

async function putObject(key: string, size: number) {
  written.push(key);
  const url = await presignPut(key, { contentType: "application/octet-stream" });
  const put = await fetch(url, {
    method: "PUT",
    body: new Uint8Array(size),
    headers: { "content-type": "application/octet-stream" },
  });
  expect(put.status).toBe(200);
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

const sizes = async (userId: string, projectId: string) => ({
  project: (await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).sizeBytes,
  user: (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).storageUsedBytes,
});

const jobOf = (id: string) => prisma.processingJob.findUniqueOrThrow({ where: { id } });

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await deleteObjects(written);
  await prisma.$disconnect();
});

describe("signature", () => {
  const secret = "s".repeat(32);
  const body = '{"status":"succeeded"}';
  const now = 1_800_000_000_000;
  const timestamp = String(now / 1000);

  it("accepts the signature of the same body made within five minutes", () => {
    const signature = signProcessingRequest(secret, timestamp, body);
    expect(signature).toMatch(/^[0-9a-f]{64}$/);
    for (const at of [now, now - 300_000, now + 300_000]) {
      expect(verifyProcessingRequest({ secret, timestamp, signature, body, now: at })).toBe(true);
    }
  });

  it("refuses other bodies, secrets, stale times and broken headers", () => {
    const signature = signProcessingRequest(secret, timestamp, body);
    const check = (input: Partial<Parameters<typeof verifyProcessingRequest>[0]>) =>
      verifyProcessingRequest({ secret, timestamp, signature, body, now, ...input });

    expect(check({ body: '{"status":"failed"}' })).toBe(false);
    expect(check({ secret: "t".repeat(32) })).toBe(false);
    expect(check({ now: now + 301_000 })).toBe(false);
    expect(check({ now: now - 301_000 })).toBe(false);
    expect(check({ timestamp: null })).toBe(false);
    expect(check({ signature: null })).toBe(false);
    expect(check({ timestamp: `${timestamp}.5` })).toBe(false);
    expect(check({ signature: signature.toUpperCase() })).toBe(false);
    expect(check({ signature: signature.slice(2) })).toBe(false);
  });
});

describe("processingOutputKey", () => {
  it("puts thumbnails and waveforms next to the original and has no single key for proxies", () => {
    const asset = { id: "a1", projectId: "p1", ownerId: "u1" };
    expect(processingOutputKey(asset, "THUMBNAIL")).toBe("u/u1/p/p1/assets/a1/thumb.jpg");
    expect(processingOutputKey(asset, "WAVEFORM")).toBe("u/u1/p/p1/assets/a1/waveform.pek");
    expect(processingOutputKey(asset, "PROXY")).toBeNull();
  });
});

describe("completeProcessingJob", () => {
  it("records the thumbnail and counts it in the storage used", async () => {
    const { user, project, asset, job } = await createJob("THUMBNAIL");
    const key = processingOutputKey(asset, "THUMBNAIL")!;
    await putObject(key, 300);
    await prisma.processingJob.update({ where: { id: job.id }, data: { status: "RUNNING" } });

    expect(await completeProcessingJob(job.id, { status: "succeeded" })).toEqual({
      id: job.id,
      status: "SUCCEEDED",
    });

    expect(await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })).toMatchObject({
      thumbKey: key,
      posterKey: null,
      derivedSizeBytes: 300n,
    });
    expect(await sizes(user.id, project.id)).toEqual({ project: 300n, user: 300n });
    expect(await jobOf(job.id)).toMatchObject({ error: null, finishedAt: expect.any(Date) });
  });

  it("records the poster made with the thumbnail and counts both", async () => {
    const { user, project, asset, job } = await createJob("THUMBNAIL");
    const key = processingOutputKey(asset, "THUMBNAIL")!;
    const posterKey = assetDerivedKey(user.id, project.id, asset.id, "poster.jpg");
    await putObject(key, 300);
    await putObject(posterKey, 30);
    await prisma.processingJob.update({ where: { id: job.id }, data: { status: "RUNNING" } });

    await completeProcessingJob(job.id, { status: "succeeded" });

    expect(await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })).toMatchObject({
      thumbKey: key,
      posterKey,
      derivedSizeBytes: 330n,
    });
    expect(await sizes(user.id, project.id)).toEqual({ project: 330n, user: 330n });
  });

  it("records the waveform next to an existing thumbnail", async () => {
    const { user, project, asset, job } = await createJob("WAVEFORM", "AUDIO");
    const thumb = await prisma.processingJob.create({
      data: { assetId: asset.id, projectId: project.id, userId: user.id, type: "THUMBNAIL" },
    });
    await putObject(processingOutputKey(asset, "THUMBNAIL")!, 100);
    await putObject(processingOutputKey(asset, "WAVEFORM")!, 40);

    await completeProcessingJob(thumb.id, { status: "succeeded" });
    await completeProcessingJob(job.id, { status: "succeeded" });

    expect(await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })).toMatchObject({
      waveformKey: processingOutputKey(asset, "WAVEFORM"),
      derivedSizeBytes: 140n,
    });
    expect(await sizes(user.id, project.id)).toEqual({ project: 140n, user: 140n });
  });

  it("answers repeated and simultaneous calls without counting the file twice", async () => {
    const { user, project, asset, job } = await createJob("THUMBNAIL");
    await putObject(processingOutputKey(asset, "THUMBNAIL")!, 300);

    const results = await Promise.all([
      completeProcessingJob(job.id, { status: "succeeded" }),
      completeProcessingJob(job.id, { status: "succeeded" }),
    ]);
    const finishedAt = (await jobOf(job.id)).finishedAt;
    const again = await completeProcessingJob(job.id, { status: "failed", error: "late" });

    for (const result of [...results, again]) expect(result.status).toBe("SUCCEEDED");
    expect(await jobOf(job.id)).toMatchObject({ status: "SUCCEEDED", error: null, finishedAt });
    expect(await sizes(user.id, project.id)).toEqual({ project: 300n, user: 300n });
  });

  it("puts a failed job back in the queue while it has attempts left", async () => {
    const { job } = await createJob("THUMBNAIL");
    const dispatchedAt = new Date(Date.now() - 600_000);
    await prisma.processingJob.update({
      where: { id: job.id },
      data: { status: "RUNNING", attempts: 1, startedAt: new Date(), dispatchedAt },
    });

    expect(
      await completeProcessingJob(job.id, { status: "failed", error: "ffmpeg exited with 255" }),
    ).toEqual({ id: job.id, status: "QUEUED" });

    const queued = await jobOf(job.id);
    expect(queued).toMatchObject({
      status: "QUEUED",
      error: "ffmpeg exited with 255",
      attempts: 1,
      finishedAt: null,
    });
    expect(queued.dispatchedAt.getTime()).toBeGreaterThan(dispatchedAt.getTime());

    await prisma.processingJob.update({
      where: { id: job.id },
      data: { status: "RUNNING", attempts: MAX_JOB_ATTEMPTS },
    });
    expect(await completeProcessingJob(job.id, { status: "failed", error: "again" })).toEqual({
      id: job.id,
      status: "FAILED",
    });
    expect(await jobOf(job.id)).toMatchObject({ error: "again", finishedAt: expect.any(Date) });
  });

  it("does not retry the job of a deleted file", async () => {
    const { asset, job } = await createJob("THUMBNAIL");
    await prisma.asset.update({ where: { id: asset.id }, data: { deletedAt: new Date() } });

    expect(await completeProcessingJob(job.id, { status: "failed", error: "x" })).toMatchObject({
      status: "FAILED",
    });
  });

  it("marks a failed job with its error once it has used all attempts", async () => {
    const { asset, job } = await createJob("WAVEFORM");
    await prisma.processingJob.update({
      where: { id: job.id },
      data: { status: "RUNNING", attempts: MAX_JOB_ATTEMPTS },
    });

    expect(await completeProcessingJob(job.id, { status: "failed", error: "no audio" })).toEqual({
      id: job.id,
      status: "FAILED",
    });

    expect(await jobOf(job.id)).toMatchObject({
      status: "FAILED",
      error: "no audio",
      finishedAt: expect.any(Date),
    });
    expect(await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })).toMatchObject({
      waveformKey: null,
    });
    expect(await completeProcessingJob(job.id, { status: "succeeded" })).toMatchObject({
      status: "FAILED",
    });
  });

  it("leaves the job running when the result is not in storage yet", async () => {
    const { asset, job } = await createJob("THUMBNAIL");

    expect(await failure(completeProcessingJob(job.id, { status: "succeeded" }))).toMatchObject({
      status: 422,
      code: "OUTPUT_MISSING",
    });
    expect(await jobOf(job.id)).toMatchObject({ status: "QUEUED", finishedAt: null });

    await putObject(processingOutputKey(asset, "THUMBNAIL")!, 10);
    expect(await completeProcessingJob(job.id, { status: "succeeded" })).toMatchObject({
      status: "SUCCEEDED",
    });
  });

  it("cancels the job of a deleted file without counting the result", async () => {
    const { user, project, asset, job } = await createJob("THUMBNAIL");
    const key = processingOutputKey(asset, "THUMBNAIL")!;
    await putObject(key, 300);
    await prisma.asset.update({ where: { id: asset.id }, data: { deletedAt: new Date() } });

    expect(await completeProcessingJob(job.id, { status: "succeeded" })).toEqual({
      id: job.id,
      status: "CANCELLED",
    });
    expect(await jobOf(job.id)).toMatchObject({ finishedAt: expect.any(Date) });
    expect(await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })).toMatchObject({
      thumbKey: null,
      derivedSizeBytes: 0n,
    });
    expect(await sizes(user.id, project.id)).toEqual({ project: 0n, user: 0n });
  });

  describe("proxy jobs", () => {
    const proxyKey = (
      asset: { id: string; projectId: string; ownerId: string },
      name: keyof typeof PROXY_FILES,
    ) => assetDerivedKey(asset.ownerId, asset.projectId, asset.id, PROXY_FILES[name].name);
    const media = { durationMs: 8000, width: 1080, height: 1920 };

    it("records the proxy levels, the audio copy and the video size", async () => {
      const { user, project, asset, job } = await createJob("PROXY");
      await putObject(proxyKey(asset, "medium"), 30);
      await putObject(proxyKey(asset, "low"), 10);
      await putObject(proxyKey(asset, "audio"), 5);

      expect(
        await completeProcessingJob(job.id, {
          status: "succeeded",
          media,
          outputs: ["medium", "low", "audio"],
        }),
      ).toMatchObject({ status: "SUCCEEDED" });

      const saved = await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } });
      expect(saved).toMatchObject({
        proxyHighKey: null,
        proxyMediumKey: proxyKey(asset, "medium"),
        proxyLowKey: proxyKey(asset, "low"),
        audioProxyKey: proxyKey(asset, "audio"),
        durationMs: 8000,
        width: 1080,
        height: 1920,
        derivedSizeBytes: 45n,
      });
      expect(await sizes(user.id, project.id)).toEqual({ project: 45n, user: 45n });
      expect(toEditorAssetDTO(saved)).toMatchObject({
        proxyR2Key: proxyKey(asset, "medium"),
        proxyHighR2Key: null,
        proxyMediumR2Key: proxyKey(asset, "medium"),
        proxyLowR2Key: proxyKey(asset, "low"),
        audioProxyR2Key: proxyKey(asset, "audio"),
        durationMs: 8000,
        width: 1080,
        height: 1920,
      });
    });

    it("keeps the job running when a reported level is not in storage", async () => {
      const { asset, job } = await createJob("PROXY");
      await putObject(proxyKey(asset, "low"), 10);

      expect(
        await failure(
          completeProcessingJob(job.id, { status: "succeeded", media, outputs: ["high", "low"] }),
        ),
      ).toMatchObject({ status: 422, code: "OUTPUT_MISSING", output: "high" });
      expect(
        await failure(completeProcessingJob(job.id, { status: "succeeded", outputs: ["audio"] })),
      ).toMatchObject({ status: 422, code: "OUTPUT_MISSING" });
      expect(await jobOf(job.id)).toMatchObject({ status: "QUEUED" });
    });

    it("records the length of a long file and leaves the proxies for later", async () => {
      const { asset, job } = await createJob("PROXY");
      const long = { durationMs: 3_600_000, width: 3840, height: 2160 };

      expect(
        await completeProcessingJob(job.id, {
          status: "deferred",
          reason: "LONG_FILE",
          media: long,
        }),
      ).toMatchObject({ status: "DEFERRED" });
      expect(await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })).toMatchObject({
        ...long,
        proxyHighKey: null,
        derivedSizeBytes: 0n,
      });
      expect(await jobOf(job.id)).toMatchObject({
        status: "DEFERRED",
        finishedAt: expect.any(Date),
      });
    });

    it("refuses a deferred result for other jobs and takes proxy failures", async () => {
      const { job: thumb } = await createJob("THUMBNAIL");
      const { job } = await createJob("PROXY");

      expect(
        await failure(
          completeProcessingJob(thumb.id, { status: "deferred", reason: "LONG_FILE", media }),
        ),
      ).toMatchObject({ status: 422, code: "JOB_TYPE_UNSUPPORTED" });

      await prisma.processingJob.update({
        where: { id: job.id },
        data: { attempts: MAX_JOB_ATTEMPTS },
      });
      expect(await completeProcessingJob(job.id, { status: "failed", error: "x" })).toMatchObject({
        status: "FAILED",
      });
    });
  });

  describe("proxy range jobs", () => {
    const media = { durationMs: 14_400_000, width: 3840, height: 2160 };

    async function createRangeJob() {
      const created = await createJob("THUMBNAIL");
      const { asset, project, user } = created;
      const range = await prisma.assetProxyRange.create({
        data: { assetId: asset.id, startMs: 6_235_000, endMs: 6_425_000 },
      });
      const job = await prisma.processingJob.create({
        data: {
          assetId: asset.id,
          projectId: project.id,
          userId: user.id,
          type: "PROXY_RANGE",
          proxyRangeId: range.id,
        },
      });
      return { ...created, range, job };
    }

    const audioKey = (asset: { id: string; projectId: string; ownerId: string }) =>
      assetDerivedKey(asset.ownerId, asset.projectId, asset.id, PROXY_FILES.audio.name);

    it("records the range levels, the audio copy and the length, and counts them once", async () => {
      const { user, project, asset, range, job } = await createRangeJob();
      await putObject(proxyRangeKey(asset, range.id, "high"), 40);
      await putObject(proxyRangeKey(asset, range.id, "medium"), 20);
      await putObject(proxyRangeKey(asset, range.id, "low"), 5);
      await putObject(audioKey(asset), 7);
      const result = {
        status: "succeeded",
        media,
        outputs: ["high", "medium", "low", "audio"],
      } as const;

      const [first, second] = await Promise.all([
        completeProcessingJob(job.id, result),
        completeProcessingJob(job.id, result),
      ]);

      expect([first.status, second.status]).toEqual(["SUCCEEDED", "SUCCEEDED"]);
      expect(
        await prisma.assetProxyRange.findUniqueOrThrow({ where: { id: range.id } }),
      ).toMatchObject({
        highKey: proxyRangeKey(asset, range.id, "high"),
        mediumKey: proxyRangeKey(asset, range.id, "medium"),
        lowKey: proxyRangeKey(asset, range.id, "low"),
        sizeBytes: 65n,
      });
      expect(await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })).toMatchObject({
        audioProxyKey: audioKey(asset),
        proxyHighKey: null,
        durationMs: 14_400_000,
        width: 3840,
        height: 2160,
        derivedSizeBytes: 72n,
      });
      expect(await sizes(user.id, project.id)).toEqual({ project: 72n, user: 72n });
    });

    it("drops the ranges once full proxies are ready and frees their space", async () => {
      const { user, project, asset, range, job } = await createRangeJob();
      await putObject(proxyRangeKey(asset, range.id, "low"), 5);
      await completeProcessingJob(job.id, { status: "succeeded", media, outputs: ["low"] });
      const waiting = await prisma.assetProxyRange.create({
        data: { assetId: asset.id, startMs: 0, endMs: 60_000 },
      });
      const waitingJob = await prisma.processingJob.create({
        data: {
          assetId: asset.id,
          projectId: project.id,
          userId: user.id,
          type: "PROXY_RANGE",
          proxyRangeId: waiting.id,
        },
      });
      const full = await prisma.processingJob.create({
        data: { assetId: asset.id, projectId: project.id, userId: user.id, type: "PROXY" },
      });
      const lowKey = assetDerivedKey(asset.ownerId, asset.projectId, asset.id, "proxy-low.mp4");
      await putObject(lowKey, 30);

      expect(
        await completeProcessingJob(full.id, { status: "succeeded", media, outputs: ["low"] }),
      ).toMatchObject({ status: "SUCCEEDED" });

      expect(
        await prisma.assetProxyRange.count({ where: { assetId: asset.id, deletedAt: null } }),
      ).toBe(0);
      expect(await headObject(proxyRangeKey(asset, range.id, "low"))).toBeNull();
      expect(await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })).toMatchObject({
        proxyLowKey: lowKey,
        derivedSizeBytes: 30n,
      });
      expect(await sizes(user.id, project.id)).toEqual({ project: 30n, user: 30n });
      await putObject(proxyRangeKey(asset, waiting.id, "low"), 8);
      expect(
        await completeProcessingJob(waitingJob.id, {
          status: "succeeded",
          media,
          outputs: ["low"],
        }),
      ).toMatchObject({ status: "CANCELLED" });
      expect(await sizes(user.id, project.id)).toEqual({ project: 30n, user: 30n });

      const later = new Date(Date.now() + CLAIM_LINK_TTL_SECONDS * 1000 + PURGE_MARGIN_MS + 60_000);
      expect(await purgeProxyRanges(later)).toBe(2);
      expect(await headObject(proxyRangeKey(asset, waiting.id, "low"))).toBeNull();
      expect(await prisma.assetProxyRange.count({ where: { assetId: asset.id } })).toBe(0);
    });

    it("keeps range sizes counted when other results arrive later", async () => {
      const { user, project, asset, range, job } = await createRangeJob();
      await putObject(proxyRangeKey(asset, range.id, "low"), 5);
      await completeProcessingJob(job.id, { status: "succeeded", media, outputs: ["low"] });
      const thumb = await prisma.processingJob.findFirstOrThrow({
        where: { assetId: asset.id, type: "THUMBNAIL" },
      });
      await putObject(processingOutputKey(asset, "THUMBNAIL")!, 10);

      await completeProcessingJob(thumb.id, { status: "succeeded" });

      expect(await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })).toMatchObject({
        derivedSizeBytes: 15n,
        audioProxyKey: null,
      });
      expect(await sizes(user.id, project.id)).toEqual({ project: 15n, user: 15n });
    });

    it("keeps the job running when a reported level is not in storage", async () => {
      const { asset, range, job } = await createRangeJob();
      await putObject(proxyRangeKey(asset, range.id, "low"), 5);

      expect(
        await failure(
          completeProcessingJob(job.id, { status: "succeeded", outputs: ["medium", "low"] }),
        ),
      ).toMatchObject({ status: 422, code: "OUTPUT_MISSING", output: "medium" });
      expect(
        await failure(completeProcessingJob(job.id, { status: "succeeded", outputs: ["audio"] })),
      ).toMatchObject({ status: 422, code: "OUTPUT_MISSING" });
      expect(
        await failure(
          completeProcessingJob(job.id, { status: "deferred", reason: "LONG_FILE", media }),
        ),
      ).toMatchObject({ status: 422, code: "JOB_TYPE_UNSUPPORTED" });
      expect(await jobOf(job.id)).toMatchObject({ status: "QUEUED" });
    });

    it("cancels the job of a deleted file and removes what it wrote", async () => {
      const { user, project, asset, range, job } = await createRangeJob();
      await putObject(proxyRangeKey(asset, range.id, "low"), 5);
      await prisma.asset.update({ where: { id: asset.id }, data: { deletedAt: new Date() } });

      expect(
        await completeProcessingJob(job.id, { status: "succeeded", outputs: ["low"] }),
      ).toMatchObject({ status: "CANCELLED" });
      expect(await headObject(proxyRangeKey(asset, range.id, "low"))).toBeNull();
      expect(
        await prisma.assetProxyRange.findUniqueOrThrow({ where: { id: range.id } }),
      ).toMatchObject({ lowKey: null, sizeBytes: 0n });
      expect(await sizes(user.id, project.id)).toEqual({ project: 0n, user: 0n });
    });

    it("retries a failed range and gives up after the last attempt", async () => {
      const { job } = await createRangeJob();

      expect(await completeProcessingJob(job.id, { status: "failed", error: "x" })).toMatchObject({
        status: "QUEUED",
      });
      await prisma.processingJob.update({
        where: { id: job.id },
        data: { attempts: MAX_JOB_ATTEMPTS },
      });
      expect(await completeProcessingJob(job.id, { status: "failed", error: "x" })).toMatchObject({
        status: "FAILED",
      });
    });
  });

  it("answers 404 for unknown jobs and refuses invalid bodies", async () => {
    const { job } = await createJob("THUMBNAIL");

    expect(await failure(completeProcessingJob("missing", { status: "succeeded" }))).toMatchObject({
      status: 404,
    });
    for (const body of [
      {},
      { status: "done" },
      { status: "failed" },
      { status: "failed", error: "" },
      { status: "failed", error: "x".repeat(2001) },
      { status: "deferred", reason: "LONG_FILE" },
      { status: "succeeded", outputs: ["huge"] },
      { status: "succeeded", media: { durationMs: -1 } },
    ]) {
      await expect(completeProcessingJob(job.id, body)).rejects.toBeInstanceOf(ZodError);
    }
    expect(await jobOf(job.id)).toMatchObject({ status: "QUEUED" });
  });
});

describe("deleting a file", () => {
  it("also deletes results the worker wrote but did not report", async () => {
    const { user, project, asset } = await createJob("THUMBNAIL");
    const thumb = processingOutputKey(asset, "THUMBNAIL")!;
    const waveform = processingOutputKey(asset, "WAVEFORM")!;
    const poster = assetDerivedKey(asset.ownerId, asset.projectId, asset.id, "poster.jpg");
    const proxies = Object.values(PROXY_FILES).map(({ name }) =>
      assetDerivedKey(asset.ownerId, asset.projectId, asset.id, name),
    );
    expect(assetFileKeys(asset)).toEqual(
      expect.arrayContaining([thumb, poster, waveform, ...proxies]),
    );
    await putObject(thumb, 10);
    await putObject(poster, 10);
    await putObject(waveform, 10);

    await deleteProjectAsset(user.id, project.id, asset.id);

    expect(await headObject(thumb)).toBeNull();
    expect(await headObject(poster)).toBeNull();
    expect(await headObject(waveform)).toBeNull();
  });

  it("also deletes the proxy ranges and frees their space", async () => {
    const { user, project, asset } = await createJob("THUMBNAIL");
    const range = await prisma.assetProxyRange.create({
      data: { assetId: asset.id, startMs: 0, endMs: 10_000 },
    });
    const job = await prisma.processingJob.create({
      data: {
        assetId: asset.id,
        projectId: project.id,
        userId: user.id,
        type: "PROXY_RANGE",
        proxyRangeId: range.id,
      },
    });
    const low = proxyRangeKey(asset, range.id, "low");
    await putObject(low, 5);
    await completeProcessingJob(job.id, { status: "succeeded", outputs: ["low"] });
    expect(await sizes(user.id, project.id)).toEqual({ project: 5n, user: 5n });

    await deleteProjectAsset(user.id, project.id, asset.id);

    expect(await headObject(low)).toBeNull();
    expect(await sizes(user.id, project.id)).toEqual({ project: 0n, user: 0n });
  });
});
