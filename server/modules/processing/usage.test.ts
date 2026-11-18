import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import type { ProcessingJobType } from "@/server/generated/prisma/client";
import { createProject } from "@/server/modules/projects";
import { currentUsagePeriod } from "@/server/modules/usage/period";
import { deleteObjects, presignPut } from "@/server/storage";
import {
  containerReserveMicroUsd,
  PLANS,
  processingCostMicroUsd,
  usageChargeMicroUsd,
  weeklyBudgetMicroUsd,
} from "@/shared/constants/plans";
import { createUser, resetDatabase } from "@/test/db";
import { claimProcessingJobs, completeProcessingJob, processingOutputKey } from "./index";
import {
  closeJobUsage,
  PREVIEW_RESERVE_SECONDS,
  PROXY_RESERVE_SECONDS,
  PROXY_SECONDS_PER_MEDIA_SECOND,
} from "./usage";

const billing = vi.hoisted(() => ({ enabled: false }));

vi.mock("@/server/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("@/server/env")>();
  return {
    env: new Proxy(env, {
      get: (target, key) =>
        key === "BILLING_ENABLED" ? billing.enabled : Reflect.get(target, key),
    }),
  };
});

vi.mock("./dispatch", async (original) => ({
  ...(await original<typeof import("./dispatch")>()),
  dispatchJobs: vi.fn(),
}));

const written: string[] = [];

async function createAsset(durationMs: number | null = null) {
  const user = await createUser();
  const project = await createProject(user.id, "Promo");
  const asset = await prisma.asset.create({
    data: {
      projectId: project.id,
      ownerId: user.id,
      uploadedById: user.id,
      kind: "VIDEO",
      originalName: "Clip.mp4",
      mimeType: "video/mp4",
      sizeBytes: 1234n,
      durationMs,
      sourceKey: `u/${user.id}/p/${project.id}/assets/usage-source.mp4`,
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

async function putObject(key: string) {
  written.push(key);
  const put = await fetch(await presignPut(key, { contentType: "application/octet-stream" }), {
    method: "PUT",
    body: new Uint8Array(8),
    headers: { "content-type": "application/octet-stream" },
  });
  expect(put.status).toBe(200);
}

async function startedSecondsAgo(jobIds: string[], seconds: number) {
  await prisma.processingJob.updateMany({
    where: { id: { in: jobIds } },
    data: { startedAt: new Date(Date.now() - seconds * 1000) },
  });
}

const holdsOf = (jobId: string) =>
  prisma.usageHold.findMany({ where: { jobId }, orderBy: { createdAt: "asc" } });

const entryOf = (jobId: string) => prisma.usageEntry.findFirst({ where: { jobId } });

const jobOf = (id: string) => prisma.processingJob.findUniqueOrThrow({ where: { id } });

async function workedSeconds(jobId: string, from?: Date) {
  const job = await jobOf(jobId);
  return (job.finishedAt!.getTime() - (from ?? job.startedAt!).getTime()) / 1000;
}

const reserved = (machine: Parameters<typeof processingCostMicroUsd>[0], seconds: number) =>
  BigInt(
    usageChargeMicroUsd(
      machine === "RUNPOD_CPU5C_8" ? "PROXY" : "PREVIEW",
      processingCostMicroUsd(machine, seconds),
    ),
  );

beforeEach(async () => {
  billing.enabled = false;
  await resetDatabase();
});

afterEach(() => {
  billing.enabled = false;
});

afterAll(async () => {
  await deleteObjects(written);
  await prisma.$disconnect();
});

describe("processing usage", () => {
  it("holds money for each claimed job against the file owner's week", async () => {
    const { user, project, asset } = await createAsset();
    const thumb = await createJob(asset, "THUMBNAIL");
    const proxy = await createJob(asset, "PROXY");

    await claimProcessingJobs({ jobIds: [thumb.id, proxy.id] });

    const [thumbHold] = await holdsOf(thumb.id);
    expect(thumbHold).toMatchObject({
      userId: user.id,
      projectId: project.id,
      kind: "PREVIEW",
      status: "RESERVED",
      amountMicroUsd: reserved("CLOUDFLARE_STANDARD_2", PREVIEW_RESERVE_SECONDS),
    });
    const [proxyHold] = await holdsOf(proxy.id);
    expect(proxyHold).toMatchObject({
      kind: "PROXY",
      amountMicroUsd: reserved("RUNPOD_CPU5C_8", PROXY_RESERVE_SECONDS),
    });
    const period = await prisma.usagePeriod.findUniqueOrThrow({
      where: { id: thumbHold.periodId },
    });
    expect(period.heldMicroUsd).toBe(thumbHold.amountMicroUsd + proxyHold.amountMicroUsd);
  });

  it("holds proxies of a file with a known length by that length", async () => {
    const { asset } = await createAsset(20 * 60_000);
    const proxy = await createJob(asset, "PROXY");

    await claimProcessingJobs({ jobIds: [proxy.id] });

    const [hold] = await holdsOf(proxy.id);
    expect(hold.amountMicroUsd).toBe(
      reserved("RUNPOD_CPU5C_8", 20 * 60 * PROXY_SECONDS_PER_MEDIA_SECOND),
    );
  });

  it("charges a finished job for the seconds its machine worked", async () => {
    const { asset } = await createAsset();
    const proxy = await createJob(asset, "PROXY");
    await claimProcessingJobs({ jobIds: [proxy.id] });
    await startedSecondsAgo([proxy.id], 90);

    await completeProcessingJob(proxy.id, {
      status: "deferred",
      reason: "LONG_FILE",
      media: { durationMs: 7_200_000 },
    });

    const seconds = await workedSeconds(proxy.id);
    expect(seconds).toBeGreaterThanOrEqual(90);
    const cost = processingCostMicroUsd("RUNPOD_CPU5C_8", seconds);
    const [hold] = await holdsOf(proxy.id);
    expect(hold.status).toBe("SETTLED");
    expect(await entryOf(proxy.id)).toMatchObject({
      type: "DEBIT",
      kind: "PROXY",
      holdId: hold.id,
      costMicroUsd: BigInt(cost),
      amountMicroUsd: BigInt(usageChargeMicroUsd("PROXY", cost)),
      units: {
        machine: "runpod-cpu5c-8-16",
        seconds,
        microUsdPerSecond: 95,
        jobType: "PROXY",
        jobStatus: "DEFERRED",
        assetName: "Clip.mp4",
      },
    });
    const period = await prisma.usagePeriod.findUniqueOrThrow({ where: { id: hold.periodId } });
    expect(period).toMatchObject({
      heldMicroUsd: 0n,
      usedMicroUsd: BigInt(usageChargeMicroUsd("PROXY", cost)),
    });
  });

  it("charges the second of two jobs claimed together only from when the first finished", async () => {
    const { asset } = await createAsset();
    const thumb = await createJob(asset, "THUMBNAIL");
    const waveform = await createJob(asset, "WAVEFORM");
    await claimProcessingJobs({ jobIds: [thumb.id, waveform.id] });
    await startedSecondsAgo([thumb.id, waveform.id], 30);
    await putObject(processingOutputKey(asset, "THUMBNAIL")!);
    await putObject(processingOutputKey(asset, "WAVEFORM")!);

    await completeProcessingJob(thumb.id, { status: "succeeded" });
    await completeProcessingJob(waveform.id, { status: "succeeded" });

    const thumbDone = (await jobOf(thumb.id)).finishedAt!;
    const thumbEntry = await entryOf(thumb.id);
    const waveformEntry = await entryOf(waveform.id);
    expect(thumbEntry?.units).toMatchObject({
      machine: "cloudflare-standard-2",
      seconds: await workedSeconds(thumb.id),
    });
    expect(waveformEntry?.units).toMatchObject({
      seconds: await workedSeconds(waveform.id, thumbDone),
    });
    expect((waveformEntry?.units as { seconds: number }).seconds).toBeLessThan(30);
  });

  it("gives the money back when a job fails and holds it again on the retry", async () => {
    const { asset } = await createAsset();
    const proxy = await createJob(asset, "PROXY");
    await claimProcessingJobs({ jobIds: [proxy.id] });

    await completeProcessingJob(proxy.id, { status: "failed", error: "ffmpeg crashed" });

    expect((await jobOf(proxy.id)).status).toBe("QUEUED");
    const [first] = await holdsOf(proxy.id);
    expect(first.status).toBe("RELEASED");

    await claimProcessingJobs({ jobIds: [proxy.id] });
    await completeProcessingJob(proxy.id, {
      status: "deferred",
      reason: "LONG_FILE",
      media: { durationMs: 7_200_000 },
    });

    const holds = await holdsOf(proxy.id);
    expect(holds.map((hold) => hold.status)).toEqual(["RELEASED", "SETTLED"]);
    expect(await prisma.usageEntry.count({ where: { jobId: proxy.id } })).toBe(1);
  });

  it("gives the money back when a job fails for good", async () => {
    const { asset } = await createAsset();
    const waveform = await createJob(asset, "WAVEFORM");
    await prisma.processingJob.update({ where: { id: waveform.id }, data: { attempts: 2 } });
    await claimProcessingJobs({ jobIds: [waveform.id] });

    await completeProcessingJob(waveform.id, { status: "failed", error: "no audio" });

    expect((await jobOf(waveform.id)).status).toBe("FAILED");
    const [hold] = await holdsOf(waveform.id);
    expect(hold.status).toBe("RELEASED");
    const period = await prisma.usagePeriod.findUniqueOrThrow({ where: { id: hold.periodId } });
    expect(period).toMatchObject({ heldMicroUsd: 0n, usedMicroUsd: 0n });
  });

  it("charges the work done before the file was deleted", async () => {
    const { asset } = await createAsset();
    const proxy = await createJob(asset, "PROXY");
    await claimProcessingJobs({ jobIds: [proxy.id] });
    await startedSecondsAgo([proxy.id], 45);
    await prisma.asset.update({ where: { id: asset.id }, data: { deletedAt: new Date() } });

    await completeProcessingJob(proxy.id, { status: "succeeded", outputs: ["high"] });

    expect((await jobOf(proxy.id)).status).toBe("CANCELLED");
    expect(await entryOf(proxy.id)).toMatchObject({
      units: { jobStatus: "CANCELLED", seconds: await workedSeconds(proxy.id) },
    });
  });

  it("charges a job once when its result is reported twice", async () => {
    const { asset } = await createAsset();
    const proxy = await createJob(asset, "PROXY");
    await claimProcessingJobs({ jobIds: [proxy.id] });
    const deferred = {
      status: "deferred",
      reason: "LONG_FILE",
      media: { durationMs: 7_200_000 },
    } as const;

    await completeProcessingJob(proxy.id, deferred);
    await completeProcessingJob(proxy.id, deferred);
    await closeJobUsage([proxy.id]);

    expect(await prisma.usageEntry.count({ where: { jobId: proxy.id } })).toBe(1);
  });

  it("settles a hold that expired while its job was still running", async () => {
    const { asset } = await createAsset();
    const proxy = await createJob(asset, "PROXY");
    await claimProcessingJobs({ jobIds: [proxy.id] });
    await prisma.usageHold.updateMany({
      where: { jobId: proxy.id },
      data: { status: "EXPIRED", expiresAt: new Date(Date.now() - 1000) },
    });
    const [hold] = await holdsOf(proxy.id);
    await prisma.usagePeriod.update({
      where: { id: hold.periodId },
      data: { heldMicroUsd: { decrement: hold.amountMicroUsd } },
    });

    await completeProcessingJob(proxy.id, {
      status: "deferred",
      reason: "LONG_FILE",
      media: { durationMs: 7_200_000 },
    });

    expect((await holdsOf(proxy.id))[0].status).toBe("SETTLED");
    expect(await entryOf(proxy.id)).not.toBeNull();
  });

  it("refuses proxies at the 99% line but still makes thumbnails in the last 1%", async () => {
    const { user, asset } = await createAsset();
    const weekAnchorAt = new Date(Date.now() - 60_000);
    const subscription = await prisma.subscription.create({
      data: {
        userId: user.id,
        providerSubscriptionId: `mem_${user.id}`,
        planId: "PLUS",
        interval: "MONTH",
        status: "ACTIVE",
        currentPeriodStart: weekAnchorAt,
        currentPeriodEnd: new Date(weekAnchorAt.getTime() + 30 * 86_400_000),
        weekAnchorAt,
      },
    });
    billing.enabled = true;
    const period = await currentUsagePeriod({
      userId: user.id,
      userCreatedAt: user.createdAt,
      subscription,
    });
    const budget = weeklyBudgetMicroUsd(PLANS.PLUS);
    await prisma.usagePeriod.update({
      where: { id: period!.id },
      data: { usedMicroUsd: BigInt(budget - containerReserveMicroUsd(PLANS.PLUS)) },
    });
    const thumb = await createJob(asset, "THUMBNAIL");
    const proxy = await createJob(asset, "PROXY");

    const claim = await claimProcessingJobs({ jobIds: [thumb.id, proxy.id] });

    expect(claim.jobs.map((job) => job.id)).toEqual([thumb.id]);
    expect(await jobOf(proxy.id)).toMatchObject({
      status: "FAILED",
      error: "USAGE_LIMIT_REACHED",
    });
    expect(await holdsOf(proxy.id)).toEqual([]);
    expect((await holdsOf(thumb.id))[0].status).toBe("RESERVED");
  });

  it("charges nothing for a job cancelled before it started", async () => {
    const { asset } = await createAsset();
    const waveform = await createJob(asset, "WAVEFORM");
    await claimProcessingJobs({ jobIds: [waveform.id] });
    await prisma.asset.update({ where: { id: asset.id }, data: { deletedAt: new Date() } });
    await prisma.processingJob.update({
      where: { id: waveform.id },
      data: { startedAt: null },
    });

    await claimProcessingJobs({ jobIds: [waveform.id] });

    expect((await jobOf(waveform.id)).status).toBe("CANCELLED");
    expect(await entryOf(waveform.id)).toMatchObject({ costMicroUsd: 0n, amountMicroUsd: 0n });
  });

  it("does not touch the hold of a job that is still running", async () => {
    const { asset } = await createAsset();
    const waveform = await createJob(asset, "WAVEFORM");
    await claimProcessingJobs({ jobIds: [waveform.id] });

    await closeJobUsage([waveform.id]);

    expect((await holdsOf(waveform.id))[0].status).toBe("RESERVED");
  });

  it("puts the job's owner on the hold, not whoever uploaded the file", async () => {
    const { user, asset } = await createAsset();
    const uploader = await createUser();
    await prisma.asset.update({ where: { id: asset.id }, data: { uploadedById: uploader.id } });
    const thumb = await createJob(asset, "THUMBNAIL");

    await claimProcessingJobs({ jobIds: [thumb.id] });

    expect((await holdsOf(thumb.id))[0].userId).toBe(user.id);
  });

  it("neither holds nor charges a job the service account asked for, even past the limit", async () => {
    const { user, asset } = await createAsset();
    const weekAnchorAt = new Date(Date.now() - 60_000);
    const subscription = await prisma.subscription.create({
      data: {
        userId: user.id,
        providerSubscriptionId: `mem_${user.id}`,
        planId: "PLUS",
        interval: "MONTH",
        status: "ACTIVE",
        currentPeriodStart: weekAnchorAt,
        currentPeriodEnd: new Date(weekAnchorAt.getTime() + 30 * 86_400_000),
        weekAnchorAt,
      },
    });
    billing.enabled = true;
    const period = await currentUsagePeriod({
      userId: user.id,
      userCreatedAt: user.createdAt,
      subscription,
    });
    await prisma.usagePeriod.update({
      where: { id: period!.id },
      data: { usedMicroUsd: BigInt(weeklyBudgetMicroUsd(PLANS.PLUS)) },
    });
    const proxy = await prisma.processingJob.update({
      where: { id: (await createJob(asset, "PROXY")).id },
      data: { billable: false },
    });

    const claimed = await claimProcessingJobs({ jobIds: [proxy.id] });
    await completeProcessingJob(proxy.id, {
      status: "deferred",
      reason: "LONG_FILE",
      media: { durationMs: 60_000 },
    });

    expect(claimed.jobs.map((job) => job.id)).toEqual([proxy.id]);
    expect(await holdsOf(proxy.id)).toEqual([]);
    expect(await entryOf(proxy.id)).toBeNull();
    expect((await jobOf(proxy.id)).status).toBe("DEFERRED");
  });
});
