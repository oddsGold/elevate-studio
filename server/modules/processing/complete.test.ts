import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { prisma } from "@/server/db";
import type { AssetKind, ProcessingJobType } from "@/server/generated/prisma/client";
import { ApiError } from "@/server/http/errors";
import { deleteProjectAsset } from "@/server/modules/assets";
import { assetFileKeys } from "@/server/modules/assets/derived";
import { createProject } from "@/server/modules/projects";
import { deleteObjects, headObject, presignPut } from "@/server/storage";
import { createUser, resetDatabase } from "@/test/db";
import { MAX_JOB_ATTEMPTS } from "./complete";
import { completeProcessingJob, processingOutputKey } from "./index";
import { signProcessingRequest, verifyProcessingRequest } from "./signature";

vi.mock("./dispatch", () => ({ dispatchJobs: vi.fn() }));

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
  it("puts thumbnails and waveforms next to the original and has no key for proxies yet", () => {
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
      derivedSizeBytes: 300n,
    });
    expect(await sizes(user.id, project.id)).toEqual({ project: 300n, user: 300n });
    expect(await jobOf(job.id)).toMatchObject({ error: null, finishedAt: expect.any(Date) });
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

  it("does not finish proxy jobs yet, but takes their failures", async () => {
    const { job } = await createJob("PROXY");

    expect(await failure(completeProcessingJob(job.id, { status: "succeeded" }))).toMatchObject({
      status: 422,
      code: "JOB_TYPE_UNSUPPORTED",
    });
    expect(await jobOf(job.id)).toMatchObject({ status: "QUEUED", finishedAt: null });

    await prisma.processingJob.update({
      where: { id: job.id },
      data: { attempts: MAX_JOB_ATTEMPTS },
    });
    expect(await completeProcessingJob(job.id, { status: "failed", error: "x" })).toMatchObject({
      status: "FAILED",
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
    expect(assetFileKeys(asset)).toEqual(expect.arrayContaining([thumb, waveform]));
    await putObject(thumb, 10);
    await putObject(waveform, 10);

    await deleteProjectAsset(user.id, project.id, asset.id);

    expect(await headObject(thumb)).toBeNull();
    expect(await headObject(waveform)).toBeNull();
  });
});
