import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { prisma } from "@/server/db";
import type { AssetKind, ProcessingJobType } from "@/server/generated/prisma/client";
import { ApiError } from "@/server/http/errors";
import { createProject } from "@/server/modules/projects";
import { deleteObjects, presignPut } from "@/server/storage";
import { createUser, resetDatabase } from "@/test/db";
import { claimProcessingJobs, completeProcessingJob, processingOutputKey } from "./index";

vi.mock("./dispatch", async (original) => ({
  ...(await original<typeof import("./dispatch")>()),
  dispatchJobs: vi.fn(),
}));

const written: string[] = [];

async function createAsset(kind: AssetKind = "VIDEO") {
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
      sizeBytes: 1234n,
      sourceKey: `u/${user.id}/p/${project.id}/assets/claim-source.mp4`,
      status: "READY",
    },
  });
  return { user, project, asset };
}

function createJob(
  asset: { id: string; projectId: string; ownerId: string },
  type: ProcessingJobType,
) {
  return prisma.processingJob.create({
    data: { assetId: asset.id, projectId: asset.projectId, userId: asset.ownerId, type },
  });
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

const jobOf = (id: string) => prisma.processingJob.findUniqueOrThrow({ where: { id } });

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await deleteObjects(written);
  await prisma.$disconnect();
});

describe("claimProcessingJobs", () => {
  it("starts the jobs and gives links to read the original and write each result", async () => {
    const { asset } = await createAsset();
    const thumb = await createJob(asset, "THUMBNAIL");
    const waveform = await createJob(asset, "WAVEFORM");
    written.push(asset.sourceKey);
    const put = await fetch(await presignPut(asset.sourceKey, { contentType: "video/mp4" }), {
      method: "PUT",
      body: "original",
      headers: { "content-type": "video/mp4" },
    });
    expect(put.status).toBe(200);

    const claim = await claimProcessingJobs({ jobIds: [thumb.id, waveform.id] });

    expect(claim).toMatchObject({
      asset: { id: asset.id, kind: "VIDEO", sizeBytes: 1234 },
      jobs: [
        {
          id: thumb.id,
          type: "THUMBNAIL",
          upload: { contentType: "image/jpeg" },
          poster: { contentType: "image/jpeg" },
        },
        { id: waveform.id, type: "WAVEFORM", upload: { contentType: "application/octet-stream" } },
      ],
    });
    expect(await (await fetch(claim.source!)).text()).toBe("original");
    for (const id of [thumb.id, waveform.id]) {
      expect(await jobOf(id)).toMatchObject({
        status: "RUNNING",
        attempts: 1,
        startedAt: expect.any(Date),
      });
    }

    const [job] = claim.jobs;
    if (!("upload" in job)) throw new Error("Expected one upload link");
    const key = processingOutputKey(asset, "THUMBNAIL")!;
    written.push(key);
    const upload = await fetch(job.upload.url, {
      method: "PUT",
      body: new Uint8Array(50),
      headers: { "content-type": job.upload.contentType },
    });
    expect(upload.status).toBe(200);
    expect(await completeProcessingJob(job.id, { status: "succeeded" })).toMatchObject({
      status: "SUCCEEDED",
    });
    expect(await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })).toMatchObject({
      thumbKey: key,
      derivedSizeBytes: 50n,
    });
  });

  it("counts every attempt and skips finished jobs", async () => {
    const { asset } = await createAsset();
    const thumb = await createJob(asset, "THUMBNAIL");
    const waveform = await createJob(asset, "WAVEFORM");
    const proxy = await createJob(asset, "PROXY");
    await prisma.processingJob.update({ where: { id: waveform.id }, data: { status: "FAILED" } });

    await claimProcessingJobs({ jobIds: [thumb.id] });
    const again = await claimProcessingJobs({ jobIds: [thumb.id, waveform.id, proxy.id] });

    expect(again.jobs.map((job) => job.id)).toEqual([thumb.id, proxy.id]);
    expect(await jobOf(thumb.id)).toMatchObject({ status: "RUNNING", attempts: 2 });
    expect(await jobOf(waveform.id)).toMatchObject({ status: "FAILED", attempts: 0 });
    expect(await jobOf(proxy.id)).toMatchObject({ status: "RUNNING", attempts: 1 });
  });

  it("gives a proxy job a link for every proxy level and the audio copy", async () => {
    const { asset } = await createAsset();
    const proxy = await prisma.processingJob.create({
      data: {
        assetId: asset.id,
        projectId: asset.projectId,
        userId: asset.ownerId,
        type: "PROXY",
        full: true,
      },
    });

    const claim = await claimProcessingJobs({ jobIds: [proxy.id] });

    expect(claim.jobs).toEqual([
      {
        id: proxy.id,
        type: "PROXY",
        full: true,
        uploads: {
          high: { url: expect.any(String), contentType: "video/mp4" },
          medium: { url: expect.any(String), contentType: "video/mp4" },
          low: { url: expect.any(String), contentType: "video/mp4" },
          audio: { url: expect.any(String), contentType: "audio/mp4" },
        },
      },
    ]);
    const [job] = claim.jobs;
    if (job.type !== "PROXY") throw new Error("Expected proxy upload links");
    expect(new URL(job.uploads.high.url).pathname).toContain(`/assets/${asset.id}/proxy-high.mp4`);
    expect(new URL(job.uploads.audio.url).pathname).toContain(`/assets/${asset.id}/audio.m4a`);
    expect(await jobOf(proxy.id)).toMatchObject({
      status: "RUNNING",
      heartbeatAt: expect.any(Date),
    });
  });

  describe("proxy range jobs", () => {
    async function createRangeJob(asset: { id: string; projectId: string; ownerId: string }) {
      const range = await prisma.assetProxyRange.create({
        data: { assetId: asset.id, startMs: 6_235_000, endMs: 6_425_000 },
      });
      const job = await prisma.processingJob.create({
        data: {
          assetId: asset.id,
          projectId: asset.projectId,
          userId: asset.ownerId,
          type: "PROXY_RANGE",
          proxyRangeId: range.id,
        },
      });
      return { range, job };
    }

    const rangeJob = (claim: Awaited<ReturnType<typeof claimProcessingJobs>>) => {
      const [job] = claim.jobs;
      if (job.type !== "PROXY_RANGE") throw new Error("Expected a range job");
      return job;
    };

    it("gives the range and a link for every level of it plus the audio copy", async () => {
      const { asset } = await createAsset();
      const { range, job } = await createRangeJob(asset);

      const claimed = rangeJob(await claimProcessingJobs({ jobIds: [job.id] }));

      expect(claimed).toEqual({
        id: job.id,
        type: "PROXY_RANGE",
        startMs: 6_235_000,
        endMs: 6_425_000,
        uploads: {
          high: { url: expect.any(String), contentType: "video/mp4" },
          medium: { url: expect.any(String), contentType: "video/mp4" },
          low: { url: expect.any(String), contentType: "video/mp4" },
          audio: { url: expect.any(String), contentType: "audio/mp4" },
        },
      });
      expect(new URL(claimed.uploads.low.url).pathname).toContain(
        `/assets/${asset.id}/proxy-range-${range.id}-low.mp4`,
      );
      expect(new URL(claimed.uploads.audio!.url).pathname).toContain(
        `/assets/${asset.id}/audio.m4a`,
      );
      expect(await jobOf(job.id)).toMatchObject({ status: "RUNNING", attempts: 1 });
    });

    it("asks only the oldest range job for the audio copy and none once it exists", async () => {
      const { asset } = await createAsset();
      const first = await createRangeJob(asset);
      const second = await createRangeJob(asset);

      expect(rangeJob(await claimProcessingJobs({ jobIds: [second.job.id] })).uploads.audio).toBe(
        undefined,
      );
      expect(
        rangeJob(await claimProcessingJobs({ jobIds: [first.job.id] })).uploads.audio,
      ).toBeDefined();

      await prisma.asset.update({ where: { id: asset.id }, data: { audioProxyKey: "audio.m4a" } });
      const third = await createRangeJob(asset);
      expect(rangeJob(await claimProcessingJobs({ jobIds: [third.job.id] })).uploads.audio).toBe(
        undefined,
      );
    });

    it("leaves the audio copy to full proxies that are being made", async () => {
      const { asset } = await createAsset();
      await prisma.processingJob.create({
        data: {
          assetId: asset.id,
          projectId: asset.projectId,
          userId: asset.ownerId,
          type: "PROXY",
          status: "RUNNING",
        },
      });
      const { job } = await createRangeJob(asset);

      expect(rangeJob(await claimProcessingJobs({ jobIds: [job.id] })).uploads.audio).toBe(
        undefined,
      );
    });
  });

  it("has nothing to do when every job is finished", async () => {
    const { asset } = await createAsset("AUDIO");
    const job = await createJob(asset, "WAVEFORM");
    await prisma.processingJob.update({ where: { id: job.id }, data: { status: "SUCCEEDED" } });

    expect(await claimProcessingJobs({ jobIds: [job.id] })).toEqual({
      asset: { id: asset.id, kind: "AUDIO", sizeBytes: 1234 },
      source: null,
      jobs: [],
    });
  });

  it("cancels the jobs of a deleted file", async () => {
    const { asset } = await createAsset();
    const thumb = await createJob(asset, "THUMBNAIL");
    const waveform = await createJob(asset, "WAVEFORM");
    await prisma.processingJob.update({
      where: { id: waveform.id },
      data: { status: "SUCCEEDED" },
    });
    await prisma.asset.update({ where: { id: asset.id }, data: { deletedAt: new Date() } });

    expect(await claimProcessingJobs({ jobIds: [thumb.id, waveform.id] })).toMatchObject({
      source: null,
      jobs: [],
    });
    expect(await jobOf(thumb.id)).toMatchObject({
      status: "CANCELLED",
      finishedAt: expect.any(Date),
    });
    expect(await jobOf(waveform.id)).toMatchObject({ status: "SUCCEEDED" });
  });

  it("refuses unknown jobs, jobs of different files and invalid bodies", async () => {
    const first = await createAsset();
    const second = await createAsset();
    const one = await createJob(first.asset, "THUMBNAIL");
    const other = await createJob(second.asset, "THUMBNAIL");

    expect(await failure(claimProcessingJobs({ jobIds: [one.id, "missing"] }))).toMatchObject({
      status: 404,
    });
    expect(await failure(claimProcessingJobs({ jobIds: [one.id, other.id] }))).toMatchObject({
      status: 422,
      code: "JOBS_FROM_DIFFERENT_FILES",
    });
    for (const body of [{}, { jobIds: [] }, { jobIds: [""] }, { jobIds: Array(11).fill(one.id) }]) {
      await expect(claimProcessingJobs(body)).rejects.toBeInstanceOf(ZodError);
    }
    expect(await jobOf(one.id)).toMatchObject({ status: "QUEUED", attempts: 0 });
  });
});
