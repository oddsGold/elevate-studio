import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import type { SubscriptionStatus } from "@/server/generated/prisma/client";
import {
  containerReserveMicroUsd,
  PLANS,
  usageChargeMicroUsd,
  weeklyBudgetMicroUsd,
} from "@/shared/constants/plans";
import { createProject } from "@/server/modules/projects";
import { createUser, resetDatabase } from "@/test/db";
import { adjustUsage, reserveUsage, settleUsage } from "./ledger";
import { currentUsagePeriod, WEEK_MS } from "./period";
import { getUsageSummary, RECENT_ENTRIES, toEditorUsageDTO } from "./summary";

const billing = vi.hoisted(() => ({ enabled: true }));

vi.mock("@/server/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("@/server/env")>();
  return {
    env: new Proxy(env, {
      get: (target, key) =>
        key === "BILLING_ENABLED" ? billing.enabled : Reflect.get(target, key),
    }),
  };
});

const DAY_MS = 24 * 60 * 60 * 1000;
const ANCHOR = new Date("2026-11-02T10:15:00Z");
const NOW = new Date(ANCHOR.getTime() + DAY_MS);
const BUDGET = weeklyBudgetMicroUsd(PLANS.PLUS);

async function subscriber(status: SubscriptionStatus = "ACTIVE") {
  const user = await createUser();
  await prisma.subscription.create({
    data: {
      userId: user.id,
      providerSubscriptionId: `mem_${user.id}`,
      planId: "PLUS",
      interval: "MONTH",
      status,
      currentPeriodStart: ANCHOR,
      currentPeriodEnd: new Date(ANCHOR.getTime() + 30 * DAY_MS),
      weekAnchorAt: ANCHOR,
    },
  });
  return user;
}

async function useMicroUsd(userId: string, usedMicroUsd: number, heldMicroUsd = 0) {
  const [user, subscription] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId } }),
    prisma.subscription.findUnique({ where: { userId } }),
  ]);
  const period = await currentUsagePeriod(
    { userId, userCreatedAt: user.createdAt, subscription },
    NOW,
  );
  await prisma.usagePeriod.update({
    where: { id: period!.id },
    data: {
      usedMicroUsd: BigInt(Math.round(usedMicroUsd)),
      heldMicroUsd: BigInt(Math.round(heldMicroUsd)),
    },
  });
}

async function charge(userId: string, kind: "PROXY" | "PREVIEW" | "CHAT", costMicroUsd: number) {
  const hold = await reserveUsage(
    { userId, kind, costMicroUsd, ttlMs: DAY_MS, jobId: `job-${kind}` },
    NOW,
  );
  await settleUsage(hold.id, {
    costMicroUsd,
    units: { jobType: kind === "PREVIEW" ? "THUMBNAIL" : kind },
  });
}

beforeEach(async () => {
  billing.enabled = true;
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("getUsageSummary", () => {
  it("shows the week, the used and held shares and when it resets", async () => {
    const user = await subscriber();
    await useMicroUsd(user.id, BUDGET / 4, BUDGET / 10);

    const summary = await getUsageSummary(user.id, { now: NOW });

    expect(summary).toMatchObject({
      billingEnabled: true,
      status: "ACTIVE",
      week: { startsAt: ANCHOR, endsAt: new Date(ANCHOR.getTime() + WEEK_MS), planId: "PLUS" },
      canUseAi: true,
      canProcess: true,
      canCreate: true,
      recent: [],
    });
    expect(summary.usedShare).toBeCloseTo(0.25, 6);
    expect(summary.heldShare).toBeCloseTo(0.1, 6);
  });

  it("splits what was charged by kind and keeps corrections apart", async () => {
    const user = await subscriber();
    await charge(user.id, "PROXY", 80_000);
    await charge(user.id, "PREVIEW", 8_000);
    await charge(user.id, "CHAT", 30_000);
    await adjustUsage(
      { userId: user.id, amountMicroUsd: -50_000, reason: "Crash", adminId: "a" },
      NOW,
    );

    const summary = await getUsageSummary(user.id, { now: NOW });

    const share = (charged: number) => charged / BUDGET;
    expect(summary.byKind.PROXY).toBeCloseTo(share(usageChargeMicroUsd("PROXY", 80_000)), 9);
    expect(summary.byKind.PREVIEW).toBeCloseTo(share(usageChargeMicroUsd("PREVIEW", 8_000)), 9);
    expect(summary.byKind.CHAT).toBeCloseTo(share(usageChargeMicroUsd("CHAT", 30_000)), 9);
    expect(summary.byKind.PIPELINE).toBe(0);
    expect(summary.adjustedShare).toBeCloseTo(share(-50_000), 9);
  });

  it("lists this week's latest entries only when asked, newest first", async () => {
    const user = await subscriber();
    await charge(user.id, "PROXY", 80_000);
    await charge(user.id, "PREVIEW", 8_000);

    expect((await getUsageSummary(user.id, { now: NOW })).recent).toEqual([]);
    const { recent } = await getUsageSummary(user.id, { now: NOW, recent: true });

    expect(recent).toMatchObject([
      { type: "DEBIT", kind: "PREVIEW", jobType: "THUMBNAIL" },
      { type: "DEBIT", kind: "PROXY", jobType: "PROXY" },
    ]);
    expect(recent[1].share).toBeCloseTo(usageChargeMicroUsd("PROXY", 80_000) / BUDGET, 9);
  });

  it("names the file of each entry, from the entry itself or else from its job", async () => {
    const user = await subscriber();
    const project = await createProject(user.id, "Promo");
    const asset = await prisma.asset.create({
      data: {
        projectId: project.id,
        ownerId: user.id,
        uploadedById: user.id,
        kind: "VIDEO",
        originalName: "Old clip.mov",
        mimeType: "video/quicktime",
        sizeBytes: 1234n,
        sourceKey: `u/${user.id}/p/${project.id}/assets/old.mov`,
        status: "READY",
      },
    });
    const job = await prisma.processingJob.create({
      data: { assetId: asset.id, projectId: project.id, userId: user.id, type: "PROXY" },
    });
    const named = await reserveUsage(
      { userId: user.id, kind: "PREVIEW", costMicroUsd: 100, ttlMs: DAY_MS, jobId: "gone" },
      NOW,
    );
    await settleUsage(named.id, {
      costMicroUsd: 100,
      units: { jobType: "THUMBNAIL", assetName: "Named.mp4" },
    });
    const old = await reserveUsage(
      { userId: user.id, kind: "PROXY", costMicroUsd: 100, ttlMs: DAY_MS, jobId: job.id },
      NOW,
    );
    await settleUsage(old.id, { costMicroUsd: 100, units: { jobType: "PROXY" } });
    await adjustUsage({ userId: user.id, amountMicroUsd: 1, reason: "r", adminId: "a" }, NOW);

    const names = async () =>
      (await getUsageSummary(user.id, { now: NOW, recent: true })).recent.map(
        (entry) => entry.assetName,
      );

    expect(await names()).toEqual([null, "Old clip.mov", "Named.mp4"]);
    await prisma.asset.delete({ where: { id: asset.id } });
    expect(await names()).toEqual([null, null, "Named.mp4"]);
  });

  it(`keeps the list to the latest ${RECENT_ENTRIES} entries`, async () => {
    const user = await subscriber();
    for (let i = 0; i < RECENT_ENTRIES + 2; i++) {
      await adjustUsage({ userId: user.id, amountMicroUsd: 1, reason: `r${i}`, adminId: "a" }, NOW);
    }

    const { recent } = await getUsageSummary(user.id, { now: NOW, recent: true });

    expect(recent).toHaveLength(RECENT_ENTRIES);
  });

  it("stops AI and proxies at the 99% line but keeps thumbnails until 100%", async () => {
    const user = await subscriber();
    const reserve = containerReserveMicroUsd(PLANS.PLUS);
    await useMicroUsd(user.id, BUDGET - reserve - 10, 10);

    const summary = await getUsageSummary(user.id, { now: NOW });

    expect(summary).toMatchObject({ canUseAi: false, canProcess: true, canCreate: true });
  });

  it("stops everything at 100%", async () => {
    const user = await subscriber();
    await useMicroUsd(user.id, BUDGET);

    const summary = await getUsageSummary(user.id, { now: NOW });

    expect(summary).toMatchObject({ canUseAi: false, canProcess: false, canCreate: false });
    expect(summary.usedShare).toBe(1);
  });

  it("has no week without a subscription", async () => {
    const user = await createUser();

    const summary = await getUsageSummary(user.id, { now: NOW });

    expect(summary).toMatchObject({
      status: "NONE",
      week: null,
      usedShare: 0,
      canUseAi: false,
      canProcess: false,
      canCreate: false,
    });
  });

  it("keeps the last week of an overdue subscription but blocks new projects", async () => {
    const user = await subscriber();
    await useMicroUsd(user.id, BUDGET / 2);
    await prisma.subscription.update({ where: { userId: user.id }, data: { status: "PAST_DUE" } });

    const summary = await getUsageSummary(user.id, { now: NOW });

    expect(summary).toMatchObject({ status: "PAST_DUE", canCreate: false });
    expect(summary.usedShare).toBeCloseTo(0.5, 6);
  });

  it("shows the real numbers while billing is off but blocks nothing", async () => {
    billing.enabled = false;
    const user = await createUser();
    const maxBudget = weeklyBudgetMicroUsd(PLANS.MAX);
    await useMicroUsd(user.id, maxBudget * 2);

    const summary = await getUsageSummary(user.id, { now: NOW });

    expect(summary).toMatchObject({
      billingEnabled: false,
      week: { planId: "MAX" },
      canUseAi: true,
      canProcess: true,
      canCreate: true,
    });
    expect(summary.usedShare).toBe(2);
  });
});

describe("toEditorUsageDTO", () => {
  it("gives the editor the shares, the flags and the reset time", async () => {
    const user = await subscriber();
    await useMicroUsd(user.id, BUDGET / 4);

    const dto = toEditorUsageDTO(await getUsageSummary(user.id, { now: NOW }));

    expect(dto).toEqual({
      billingEnabled: true,
      status: "ACTIVE",
      usedShare: expect.closeTo(0.25, 6),
      heldShare: 0,
      canUseAi: true,
      canProcess: true,
      canCreate: true,
      resetsAt: new Date(ANCHOR.getTime() + WEEK_MS).toISOString(),
    });
  });

  it("has no reset time without a week", async () => {
    const user = await createUser();

    expect(toEditorUsageDTO(await getUsageSummary(user.id, { now: NOW })).resetsAt).toBeNull();
  });
});
