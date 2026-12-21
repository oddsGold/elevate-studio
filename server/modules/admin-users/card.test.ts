import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import type { BillingPayment } from "@/server/modules/billing/manage";
import { createUser, resetDatabase } from "@/test/db";
import { getUserBilling, getUserCard } from "./card";

vi.mock("@/server/modules/billing/account", () => ({ billingAvailable: () => true }));

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-12T12:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);
const options = { now: NOW, billingEnabled: true };

function session(userId: string, createdAt: Date, expiresAt: Date, city: string | null = null) {
  return prisma.session.create({
    data: {
      id: `${userId}-${createdAt.getTime()}`,
      token: `${userId}-${createdAt.getTime()}`,
      userId,
      createdAt,
      expiresAt,
      ipAddress: "198.51.100.4",
      userAgent: "Mozilla/5.0 (Macintosh) Safari/605.1.15",
      city,
      country: city ? "UA" : null,
    },
  });
}

function period(userId: string, startsAt: Date, usedMicroUsd: bigint) {
  return prisma.usagePeriod.create({
    data: {
      userId,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 7 * DAY),
      planId: "PRO",
      budgetMicroUsd: 1_000_000n,
      containerReserveMicroUsd: 0n,
      usedMicroUsd,
    },
  });
}

async function projectWithFile(ownerId: string, name: string, deleted = false) {
  const project = await prisma.project.create({
    data: { ownerId, name, sizeBytes: 2048n, deletedAt: deleted ? daysAgo(1) : null },
  });
  const asset = await prisma.asset.create({
    data: {
      projectId: project.id,
      ownerId,
      uploadedById: ownerId,
      kind: "VIDEO",
      originalName: `${name}.mp4`,
      mimeType: "video/mp4",
      sizeBytes: 1024n,
      sourceKey: `projects/${project.id}/source.mp4`,
      status: "READY",
    },
  });
  return { project, asset };
}

function job(
  userId: string,
  target: { project: { id: string }; asset: { id: string } },
  status: "QUEUED" | "RUNNING" | "FAILED" | "SUCCEEDED",
  updatedAt: Date,
) {
  return prisma.processingJob.create({
    data: {
      userId,
      projectId: target.project.id,
      assetId: target.asset.id,
      type: "PROXY",
      status,
      error: status === "FAILED" ? "ffmpeg exited with 1" : null,
      createdAt: updatedAt,
      updatedAt,
    },
  });
}

beforeEach(resetDatabase);

afterAll(() => prisma.$disconnect());

describe("getUserCard", () => {
  it("returns nothing for an unknown user", async () => {
    expect(await getUserCard("missing", options)).toBeNull();
  });

  it("shows how the user signs in and the devices that are still signed in", async () => {
    const user = await createUser({ email: "ann@example.com" });
    await prisma.account.createMany({
      data: [
        { id: "a1", accountId: user.id, providerId: "credential", userId: user.id },
        { id: "a2", accountId: "g-1", providerId: "google", userId: user.id },
      ],
    });
    await session(user.id, daysAgo(40), daysAgo(10));
    await session(user.id, daysAgo(3), daysAgo(-27), "Kyiv");

    const card = await getUserCard(user.id, options);

    expect(card?.signInMethods).toEqual(["credential", "google"]);
    expect(card?.sessions).toHaveLength(1);
    expect(card?.sessions[0]).toMatchObject({ city: "Kyiv", country: "UA" });
    expect(card?.lastSignInAt).toEqual(daysAgo(3));

    await prisma.user.update({ where: { id: user.id }, data: { lastSignInAt: daysAgo(1) } });
    expect((await getUserCard(user.id, options))?.lastSignInAt).toEqual(daysAgo(1));
  });

  it("finds other accounts that took a trial with the same card or Whop member", async () => {
    const user = await createUser({ email: "first@example.com" });
    const sameCard = await createUser({ email: "card@example.com" });
    const sameMember = await createUser({ email: "member@example.com" });
    const stranger = await createUser({ email: "stranger@example.com" });
    const claim = (userId: string, cardFingerprint: string | null, whopMemberId: string | null) =>
      prisma.trialClaim.create({
        data: {
          userId,
          provider: "WHOP",
          providerSubscriptionId: `mem_${userId}`,
          cardFingerprint,
          whopMemberId,
          deniedAt: userId === user.id ? null : daysAgo(1),
        },
      });
    await claim(user.id, "fp_1", "mber_1");
    await claim(sameCard.id, "fp_1", "mber_2");
    await claim(sameMember.id, "fp_3", "mber_1");
    await claim(stranger.id, "fp_9", "mber_9");

    const card = await getUserCard(user.id, options);

    expect(card?.trial.claim?.deniedAt).toBeNull();
    expect(
      card?.trial.linked.map((other) => [other.email, other.sameCard, other.sameWhopMember]),
    ).toEqual(
      expect.arrayContaining([
        ["card@example.com", true, false],
        ["member@example.com", false, true],
      ]),
    );
    expect(card?.trial.linked).toHaveLength(2);
  });

  it("shows the weekly usage, its history, the charges and the resets", async () => {
    const user = await createUser();
    const old = await period(user.id, daysAgo(10), 900_000n);
    const current = await period(user.id, daysAgo(3), 250_000n);
    await prisma.usageEntry.create({
      data: {
        userId: user.id,
        periodId: current.id,
        type: "DEBIT",
        kind: "PROXY",
        amountMicroUsd: 250_000n,
        costMicroUsd: 90_000n,
        usedAfterMicroUsd: 250_000n,
        units: { jobType: "PROXY", assetName: "clip.mp4" },
      },
    });
    await prisma.usageReset.createMany({
      data: [
        {
          userId: user.id,
          periodId: old.id,
          planId: "PRO",
          priceMicroUsd: 5_000_000n,
          provider: "WHOP",
          providerPaymentId: "pay_used",
          status: "APPLIED",
        },
        {
          userId: user.id,
          planId: "PRO",
          priceMicroUsd: 5_000_000n,
          provider: "WHOP",
          providerPaymentId: "pay_stock",
          status: "PAID",
          expiresAt: daysAgo(-10),
        },
      ],
    });

    const card = await getUserCard(user.id, options);

    expect(card?.usage.week).toMatchObject({ id: current.id, usedShare: 0.25 });
    expect(card?.usage.weeks.map((week) => week.id)).toEqual([current.id, old.id]);
    expect(card?.usage.entries[0]).toMatchObject({
      kind: "PROXY",
      share: 0.25,
      costMicroUsd: 90_000n,
      assetName: "clip.mp4",
    });
    expect(card?.usage.resets).toHaveLength(2);
    expect(card?.usage.resetsInStock).toBe(1);
  });

  it("does not open a new week just because an admin looked", async () => {
    const user = await createUser();
    await prisma.subscription.create({
      data: {
        userId: user.id,
        providerSubscriptionId: "mem_1",
        planId: "PRO",
        interval: "MONTH",
        status: "ACTIVE",
        currentPeriodStart: daysAgo(3),
        currentPeriodEnd: daysAgo(-27),
        weekAnchorAt: daysAgo(3),
      },
    });

    const card = await getUserCard(user.id, options);

    expect(card?.usage.week).toBeNull();
    expect(await prisma.usagePeriod.count()).toBe(0);
  });

  it("lists live projects with their files and the processing that runs or failed lately", async () => {
    const user = await createUser();
    const live = await projectWithFile(user.id, "Trip");
    await projectWithFile(user.id, "Old", true);
    await job(user.id, live, "RUNNING", daysAgo(0));
    await job(user.id, live, "FAILED", daysAgo(2));
    await job(user.id, live, "FAILED", daysAgo(45));
    await job(user.id, live, "SUCCEEDED", daysAgo(1));
    await prisma.processingJob.updateMany({
      where: { status: "SUCCEEDED" },
      data: { startedAt: daysAgo(1), finishedAt: new Date(daysAgo(1).getTime() + 20_000) },
    });

    const card = await getUserCard(user.id, options);

    expect(card?.projects.total).toBe(1);
    expect(card?.projects.items[0]).toMatchObject({ name: "Trip", files: 1, sizeBytes: 2048n });
    expect(card?.processing.open.map((item) => item.status)).toEqual(["RUNNING"]);
    expect(card?.processing.failed).toHaveLength(1);
    expect(card?.processing.failed[0]).toMatchObject({
      error: "ffmpeg exited with 1",
      assetName: "Trip.mp4",
      projectName: "Trip",
    });
    expect(card?.processing.cost).toEqual({ cloudflareMicroUsd: 0, runpodMicroUsd: 20 * 95 });
  });

  it("lists free access given to the user's email", async () => {
    const user = await createUser({ email: "free@example.com" });
    await prisma.accessGrant.createMany({
      data: [
        { email: "free@example.com", planId: "MAX", startsAt: daysAgo(5) },
        { email: "free@example.com", planId: "PLUS", startsAt: daysAgo(20), revokedAt: daysAgo(6) },
      ],
    });

    const card = await getUserCard(user.id, options);

    expect(card?.status).toBe("FREE_ACCESS");
    expect(card?.grants.map((grant) => [grant.planId, grant.state, grant.applies])).toEqual([
      ["MAX", "ACTIVE", true],
      ["PLUS", "REVOKED", false],
    ]);
    expect(card?.filesDeletion).toBeNull();
  });

  it("shows when the files go and what was deleted automatically", async () => {
    const user = await createUser({ email: "ended@example.com" });
    await prisma.accessGrant.create({
      data: { email: user.email, planId: "PRO", startsAt: daysAgo(30), revokedAt: daysAgo(2) },
    });
    await prisma.storageDeletion.create({
      data: {
        userId: user.id,
        reason: "ACCESS_ENDED",
        projects: 2,
        bytes: 5_000_000n,
        projectNames: ["Trip", "Untitled"],
        createdAt: daysAgo(40),
      },
    });

    const card = await getUserCard(user.id, options);

    expect(card?.filesDeletion).toEqual({ at: daysAgo(-5), cause: "FREE_ACCESS" });
    expect(card?.storageDeletions).toEqual([
      expect.objectContaining({ reason: "ACCESS_ENDED", projects: 2, bytes: 5_000_000n }),
    ]);
    expect((await getUserCard(user.id, { ...options, billingEnabled: false }))?.filesDeletion).toBe(
      null,
    );
  });
});

describe("getUserBilling", () => {
  const payment = (id: string, overrides: Partial<BillingPayment> = {}): BillingPayment => ({
    id,
    at: daysAgo(1),
    status: "PAID",
    amount: { currency: "usd", amount: "19.00" },
    charged: null,
    card: "Visa •••• 4242",
    trialStart: false,
    receipt: true,
    retryable: false,
    refundable: true,
    refunded: null,
    purpose: null,
    ...overrides,
  });

  it("stays quiet for users without a Whop member", async () => {
    const user = await createUser();
    expect(await getUserBilling({ id: user.id, whopMemberId: null })).toEqual({
      connected: false,
    });
  });

  it("marks what each payment was for", async () => {
    const user = await createUser();
    await prisma.usageReset.create({
      data: {
        userId: user.id,
        planId: "PRO",
        priceMicroUsd: 5_000_000n,
        provider: "WHOP",
        providerPaymentId: "pay_reset",
      },
    });
    const source = {
      card: vi.fn(async () => ({
        brand: "visa",
        last4: "4242",
        expMonth: 1,
        expYear: 2030,
        expired: false,
      })),
      payments: vi.fn(async () => [
        payment("pay_reset"),
        payment("pay_reset_failed", { status: "FAILED", purpose: "usage_reset" }),
        payment("pay_change", { purpose: "plan_change" }),
        payment("pay_trial", { trialStart: true }),
        payment("pay_month"),
      ]),
    };

    const billing = await getUserBilling(
      { id: user.id, whopMemberId: "mber_1" },
      { billingEnabled: true, source },
    );

    expect(billing.connected && billing.card?.last4).toBe("4242");
    expect(billing.connected && billing.payments?.map((item) => [item.id, item.purpose])).toEqual([
      ["pay_reset", "USAGE_RESET"],
      ["pay_reset_failed", "USAGE_RESET"],
      ["pay_change", "PLAN_CHANGE"],
      ["pay_trial", "TRIAL_START"],
      ["pay_month", "SUBSCRIPTION"],
    ]);
  });

  it("keeps the rest of the card working when Whop doesn't answer", async () => {
    const user = await createUser();
    const source = {
      card: vi.fn(async () => {
        throw new Error("Whop is down");
      }),
      payments: vi.fn(async () => {
        throw new Error("Whop is down");
      }),
    };

    const billing = await getUserBilling(
      { id: user.id, whopMemberId: "mber_1" },
      { billingEnabled: true, source },
    );

    expect(billing).toEqual({ connected: true, card: undefined, payments: undefined });
  });
});
