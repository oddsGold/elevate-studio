import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import type { ProcessingJobStatus, ProcessingJobType } from "@/server/generated/prisma/client";
import { createProject } from "@/server/modules/projects";
import { createUser, resetDatabase } from "@/test/db";
import { errorReason, getProcessingReport, userProcessingCost } from "./processing";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-19T15:00:00Z");
const at = (iso: string) => new Date(iso);

async function asset(userId: string, durationMs: number | null = 120_000) {
  const project = await createProject(userId, "Promo");
  return prisma.asset.create({
    data: {
      projectId: project.id,
      ownerId: userId,
      uploadedById: userId,
      kind: "VIDEO",
      originalName: "Clip.mp4",
      mimeType: "video/mp4",
      sizeBytes: 1234n,
      sourceKey: `u/${userId}/p/${project.id}/assets/source.mp4`,
      status: "READY",
      durationMs,
    },
  });
}

type Source = { id: string; projectId: string; ownerId: string };

function job(
  source: Source,
  type: ProcessingJobType,
  {
    status = "SUCCEEDED",
    createdAt,
    startedAt,
    seconds = 0,
    error = null,
    attempts = 1,
    full = false,
  }: {
    status?: ProcessingJobStatus;
    createdAt?: Date;
    startedAt?: Date | null;
    seconds?: number;
    error?: string | null;
    attempts?: number;
    full?: boolean;
  },
) {
  return prisma.processingJob.create({
    data: {
      assetId: source.id,
      projectId: source.projectId,
      userId: source.ownerId,
      type,
      status,
      attempts,
      full,
      error,
      createdAt: createdAt ?? startedAt ?? NOW,
      startedAt,
      finishedAt:
        status === "QUEUED" || status === "RUNNING" || status === "DEFERRED"
          ? null
          : new Date((startedAt ?? createdAt ?? NOW).getTime() + seconds * 1000),
    },
  });
}

beforeEach(() => resetDatabase());

afterAll(() => prisma.$disconnect());

describe("errorReason", () => {
  it("sorts error texts into reasons", () => {
    expect(errorReason("USAGE_LIMIT_REACHED")).toBe("LIMIT");
    expect(errorReason("STORAGE_QUOTA_EXCEEDED")).toBe("LIMIT");
    expect(errorReason("Media worker did not pick up the job")).toBe("NOT_PICKED_UP");
    expect(errorReason("Media worker stopped responding")).toBe("STOPPED_RESPONDING");
    expect(errorReason("Media worker exited with code 137")).toBe("CRASHED");
    expect(errorReason("Media worker timed out after 90 s")).toBe("CRASHED");
    expect(errorReason("File has no video track")).toBe("FILE");
    expect(errorReason("File duration is unknown")).toBe("FILE");
    expect(errorReason("ffmpeg exited with 1: Invalid data found")).toBe("FFMPEG");
    expect(errorReason("Download failed with HTTP 403")).toBe("TRANSFER");
    expect(errorReason("fetch failed")).toBe("TRANSFER");
    expect(errorReason("Something odd")).toBe("OTHER");
    expect(errorReason(null)).toBe("OTHER");
  });
});

describe("getProcessingReport", () => {
  it("counts jobs and averages the time by type", async () => {
    const user = await createUser();
    const source = await asset(user.id);
    const day = at("2026-12-18T10:00:00Z");
    await job(source, "THUMBNAIL", {
      createdAt: day,
      startedAt: new Date(day.getTime() + 4000),
      seconds: 10,
    });
    await job(source, "THUMBNAIL", {
      createdAt: day,
      startedAt: new Date(day.getTime() + 8000),
      seconds: 30,
    });
    await job(source, "PROXY", {
      createdAt: day,
      startedAt: new Date(day.getTime() + 2000),
      seconds: 60,
    });
    await job(source, "PROXY", {
      createdAt: new Date(day.getTime() - DAY),
      startedAt: new Date(day.getTime() + 3000),
      seconds: 60,
      full: true,
    });
    await job(source, "WAVEFORM", { status: "QUEUED", createdAt: day });
    await job(source, "WAVEFORM", { status: "CANCELLED", createdAt: day });
    await job(source, "THUMBNAIL", {
      startedAt: new Date(NOW.getTime() - 40 * DAY),
      seconds: 999,
    });

    const report = await getProcessingReport(30, NOW);

    expect(report.jobs).toEqual({ succeeded: 4, failed: 0, cancelled: 1, open: 1 });
    const thumbnails = report.times.find((row) => row.type === "THUMBNAIL");
    expect(thumbnails).toMatchObject({
      jobs: 2,
      waitSeconds: 6,
      runSeconds: 20,
      secondsPerMediaMinute: null,
    });
    expect(thumbnails?.runP95Seconds).toBeCloseTo(29);
    expect(report.times.find((row) => row.type === "PROXY")).toMatchObject({
      jobs: 2,
      waitSeconds: 2,
      runSeconds: 60,
      secondsPerMediaMinute: 30,
    });
  });

  it("groups failed jobs by type and reason and lists the latest", async () => {
    const user = await createUser({ email: "fails@example.com" });
    const source = await asset(user.id);
    await job(source, "THUMBNAIL", {
      status: "FAILED",
      startedAt: at("2026-12-17T10:00:00Z"),
      error: "ffmpeg exited with 1: broken",
    });
    await job(source, "THUMBNAIL", {
      status: "FAILED",
      startedAt: at("2026-12-18T10:00:00Z"),
      error: "ffmpeg exited with 69: other",
    });
    await job(source, "PROXY", {
      status: "FAILED",
      startedAt: at("2026-12-18T11:00:00Z"),
      error: "USAGE_LIMIT_REACHED",
    });
    await job(source, "PROXY", {
      status: "FAILED",
      startedAt: at("2026-10-01T11:00:00Z"),
      error: "USAGE_LIMIT_REACHED",
    });

    const report = await getProcessingReport(30, NOW);

    expect(report.jobs.failed).toBe(3);
    expect(report.errors).toEqual([
      {
        type: "THUMBNAIL",
        reason: "FFMPEG",
        jobs: 2,
        lastAt: at("2026-12-18T10:00:00Z"),
        example: "ffmpeg exited with 69: other",
      },
      {
        type: "PROXY",
        reason: "LIMIT",
        jobs: 1,
        lastAt: at("2026-12-18T11:00:00Z"),
        example: "USAGE_LIMIT_REACHED",
      },
    ]);
    expect(report.failed.map((row) => [row.type, row.reason, row.email])).toEqual([
      ["PROXY", "LIMIT", "fails@example.com"],
      ["THUMBNAIL", "FFMPEG", "fails@example.com"],
      ["THUMBNAIL", "FFMPEG", "fails@example.com"],
    ]);
  });

  it("adds up the cost by day and by user, with deleted accounts apart", async () => {
    const big = await createUser({ email: "big@example.com" });
    const small = await createUser({ email: "small@example.com" });
    const bigSource = await asset(big.id);
    const smallSource = await asset(small.id);
    const started = at("2026-12-19T10:00:00Z");
    await job(bigSource, "THUMBNAIL", { startedAt: started, seconds: 100 });
    await job(bigSource, "WAVEFORM", { startedAt: started, seconds: 60 });
    await job(bigSource, "PROXY", { startedAt: at("2026-12-15T10:00:00Z"), seconds: 100 });
    await job(smallSource, "PROXY", { startedAt: started, seconds: 10 });
    await prisma.deletedProcessingCost.create({
      data: { day: at("2026-12-16T00:00:00Z"), cloudflareMicroUsd: 7n, runpodMicroUsd: 11n },
    });

    const report = await getProcessingReport(7, NOW);

    expect(report.days).toHaveLength(7);
    expect(report.days.at(-1)).toEqual({
      day: "2026-12-19",
      cloudflareMicroUsd: 100 * 36,
      runpodMicroUsd: 10 * 95,
    });
    expect(report.cost).toEqual({
      cloudflareMicroUsd: 100 * 36 + 7,
      runpodMicroUsd: 110 * 95 + 11,
    });
    expect(report.users).toEqual([
      {
        userId: big.id,
        email: "big@example.com",
        jobs: 3,
        cloudflareMicroUsd: 3600,
        runpodMicroUsd: 9500,
      },
      {
        userId: small.id,
        email: "small@example.com",
        jobs: 1,
        cloudflareMicroUsd: 0,
        runpodMicroUsd: 950,
      },
    ]);
    expect(report.usersWithCost).toBe(2);
    expect(report.deletedUsers).toEqual({ cloudflareMicroUsd: 7, runpodMicroUsd: 11 });

    expect(await userProcessingCost(big.id, at("2026-12-18T00:00:00Z"), NOW)).toEqual({
      cloudflareMicroUsd: 3600,
      runpodMicroUsd: 0,
    });
  });
});
