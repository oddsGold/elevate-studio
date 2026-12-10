import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import type { ProcessingJobType } from "@/server/generated/prisma/client";
import { createProject } from "@/server/modules/projects";
import { createUser, resetDatabase } from "@/test/db";
import { forgetActivityCache, getDashboard, markActive, recordDailyStats } from ".";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-08T15:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);

async function asset(userId: string) {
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
    },
  });
}

function job(
  source: { id: string; projectId: string; ownerId: string },
  type: ProcessingJobType,
  startedAt: Date,
  seconds: number,
) {
  return prisma.processingJob.create({
    data: {
      assetId: source.id,
      projectId: source.projectId,
      userId: source.ownerId,
      type,
      status: "SUCCEEDED",
      startedAt,
      finishedAt: new Date(startedAt.getTime() + seconds * 1000),
    },
  });
}

beforeEach(async () => {
  await resetDatabase();
  forgetActivityCache();
});

afterAll(() => prisma.$disconnect());

describe("markActive", () => {
  it("writes one row per person per day", async () => {
    const user = await createUser();

    await markActive(user.id, NOW);
    await markActive(user.id, new Date(NOW.getTime() + 60_000));
    forgetActivityCache();
    await markActive(user.id, NOW);
    await markActive(user.id, new Date(NOW.getTime() + DAY));

    const days = await prisma.userActivityDay.findMany({ orderBy: { day: "asc" } });
    expect(days.map((row) => row.day.toISOString().slice(0, 10))).toEqual([
      "2026-12-08",
      "2026-12-09",
    ]);
  });
});

describe("recordDailyStats", () => {
  it("keeps one snapshot per day with the latest numbers", async () => {
    await createUser({ storageUsedBytes: 1000n });
    await recordDailyStats(NOW);
    await createUser({ storageUsedBytes: 500n });

    expect(await recordDailyStats(new Date(NOW.getTime() + 60_000))).toEqual({
      day: "2026-12-08",
      users: 2,
      storageBytes: "1500",
    });
    expect(await prisma.dailyStat.count()).toBe(1);
  });
});

describe("getDashboard", () => {
  it("counts people, new sign-ups and who was active", async () => {
    const today = await createUser();
    const lastWeek = await createUser();
    const lastMonth = await createUser();
    const old = await createUser();
    await prisma.user.update({ where: { id: today.id }, data: { createdAt: NOW } });
    await prisma.user.update({
      where: { id: lastWeek.id },
      data: { createdAt: daysAgo(5), role: "ADMIN" },
    });
    await prisma.user.update({ where: { id: lastMonth.id }, data: { createdAt: daysAgo(20) } });
    await prisma.user.update({ where: { id: old.id }, data: { createdAt: daysAgo(90) } });

    await markActive(today.id, NOW);
    await prisma.session.create({
      data: {
        id: "s1",
        token: "t1",
        userId: lastWeek.id,
        expiresAt: daysAgo(-20),
        updatedAt: daysAgo(3),
      },
    });
    const project = await createProject(lastMonth.id, "Old cut");
    await prisma.project.update({
      where: { id: project.id },
      data: { lastOpenedAt: daysAgo(15) },
    });

    const { users, days } = await getDashboard(30, NOW);

    expect(users).toEqual({
      total: 4,
      admins: 1,
      newToday: 1,
      new7: 2,
      new30: 3,
      active7: 2,
      active30: 3,
    });
    expect(days).toHaveLength(30);
    expect(days.at(-1)).toMatchObject({ day: "2026-12-08", signups: 1, active: 1 });
    expect(days.at(-6)).toMatchObject({ day: "2026-12-03", signups: 1, active: null });
  });

  it("adds up storage, its R2 price and the processing cost by day", async () => {
    const user = await createUser({ storageUsedBytes: 200_000_000_000n });
    const source = await asset(user.id);
    const startedToday = new Date("2026-12-08T10:00:00Z");
    await job(source, "THUMBNAIL", startedToday, 100);
    await job(source, "WAVEFORM", startedToday, 60);
    await job(source, "PROXY", new Date("2026-12-08T11:00:00Z"), 10);
    await job(source, "PROXY", new Date("2026-11-30T11:00:00Z"), 20);
    await recordDailyStats(daysAgo(1));

    const dashboard = await getDashboard(30, NOW);

    expect(dashboard.storage).toEqual({ bytes: "200000000000", r2MicroUsdPerMonth: 3_000_000 });
    expect(dashboard.processing).toEqual({
      todayMicroUsd: 100 * 36 + 10 * 95,
      last30MicroUsd: 100 * 36 + 10 * 95 + 20 * 95,
    });
    expect(dashboard.days.at(-1)).toMatchObject({
      cloudflareMicroUsd: 3600,
      runpodMicroUsd: 950,
      users: null,
    });
    expect(dashboard.days.at(-2)).toMatchObject({
      day: "2026-12-07",
      users: 1,
      storageBytes: "200000000000",
    });
  });
});
