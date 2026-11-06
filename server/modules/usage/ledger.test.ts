import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import type { SubscriptionStatus } from "@/server/generated/prisma/client";
import {
  containerReserveMicroUsd,
  PLANS,
  usageChargeMicroUsd,
  weeklyBudgetMicroUsd,
} from "@/shared/constants/plans";
import { createUser, resetDatabase } from "@/test/db";
import { releaseUsage, reserveUsage, settleUsage } from "./ledger";
import { currentUsagePeriod, WEEK_MS } from "./period";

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
const HOUR_MS = 60 * 60 * 1000;
const ANCHOR = new Date("2026-11-02T10:15:00Z");
const NOW = new Date(ANCHOR.getTime() + DAY_MS);

const BUDGET = BigInt(weeklyBudgetMicroUsd(PLANS.PLUS));
const RESERVE = BigInt(containerReserveMicroUsd(PLANS.PLUS));

const later = (ms: number) => new Date(NOW.getTime() + ms);

async function subscribe(userId: string, status: SubscriptionStatus = "ACTIVE") {
  await prisma.subscription.create({
    data: {
      userId,
      stripeSubscriptionId: `sub_${userId}`,
      planId: "PLUS",
      interval: "MONTH",
      status,
      currentPeriodStart: ANCHOR,
      currentPeriodEnd: new Date(ANCHOR.getTime() + 30 * DAY_MS),
      weekAnchorAt: ANCHOR,
    },
  });
}

async function subscriber(status: SubscriptionStatus = "ACTIVE") {
  const user = await createUser();
  await subscribe(user.id, status);
  return user;
}

async function weekOf(userId: string, now = NOW) {
  const [user, subscription] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId } }),
    prisma.subscription.findUnique({ where: { userId } }),
  ]);
  const period = await currentUsagePeriod(
    { userId, userCreatedAt: user.createdAt, subscription },
    now,
  );
  if (!period) throw new Error("no week");
  return period;
}

async function useUpTo(userId: string, usedMicroUsd: bigint) {
  const { id } = await weekOf(userId);
  await prisma.usagePeriod.update({ where: { id }, data: { usedMicroUsd } });
}

const reserve = (
  userId: string,
  kind: "CHAT" | "PROXY" | "PREVIEW" = "PROXY",
  costMicroUsd = 220_000,
  now = NOW,
) =>
  reserveUsage({ userId, kind, costMicroUsd, ttlMs: HOUR_MS, projectId: "p1", jobId: "j1" }, now);

const freshWeek = (userId: string) =>
  prisma.usagePeriod.findFirstOrThrow({ where: { userId }, orderBy: { startsAt: "asc" } });

beforeEach(async () => {
  billing.enabled = true;
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("reserveUsage", () => {
  it("holds the expected charge in the current week", async () => {
    const user = await subscriber();

    const hold = await reserve(user.id, "PROXY", 220_000);

    expect(hold).toMatchObject({
      status: "RESERVED",
      kind: "PROXY",
      projectId: "p1",
      jobId: "j1",
      amountMicroUsd: 275_000n,
      expiresAt: later(HOUR_MS),
    });
    expect(await freshWeek(user.id)).toMatchObject({
      id: hold.periodId,
      startsAt: ANCHOR,
      usedMicroUsd: 0n,
      heldMicroUsd: 275_000n,
    });
  });

  it("stops AI and proxies at 99% of the week", async () => {
    const user = await subscriber();
    await useUpTo(user.id, BUDGET - RESERVE - 1n);
    await reserve(user.id, "CHAT", 3);

    for (const kind of ["CHAT", "PROXY"] as const) {
      await expect(reserve(user.id, kind)).rejects.toMatchObject({
        status: 402,
        details: { code: "USAGE_LIMIT_REACHED" },
      });
    }
  });

  it("keeps the last 1% for thumbnails and waveforms", async () => {
    const user = await subscriber();
    await useUpTo(user.id, BUDGET - RESERVE);

    await expect(reserve(user.id, "PROXY")).rejects.toMatchObject({ status: 402 });
    const hold = await reserve(user.id, "PREVIEW", 1_000);

    expect(hold.status).toBe("RESERVED");
  });

  it("stops thumbnails and waveforms at 100%", async () => {
    const user = await subscriber();
    await useUpTo(user.id, BUDGET);

    await expect(reserve(user.id, "PREVIEW", 1_000)).rejects.toMatchObject({
      status: 402,
      details: { code: "USAGE_LIMIT_REACHED" },
    });
  });

  it("counts what is already held", async () => {
    const user = await subscriber();
    await useUpTo(user.id, BUDGET - RESERVE - 300_000n);

    await reserve(user.id, "PROXY", 240_000);

    await expect(reserve(user.id, "PROXY", 1_000)).rejects.toMatchObject({ status: 402 });
  });

  it("lets only one of many parallel requests take the last room", async () => {
    const user = await subscriber();
    await useUpTo(user.id, BUDGET - RESERVE - 1n);

    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () => reserve(user.id, "PROXY", 220_000)),
    );

    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect((await freshWeek(user.id)).heldMicroUsd).toBe(275_000n);
    expect(await prisma.usageHold.count()).toBe(1);
  });

  it("expires overdue holds of the user before a new one", async () => {
    const user = await subscriber();
    const old = await reserve(user.id, "PROXY", 220_000);
    await useUpTo(user.id, BUDGET - RESERVE - 200_000n);

    await expect(reserve(user.id, "PROXY", 1_000, later(HOUR_MS - 1))).rejects.toMatchObject({
      status: 402,
    });
    const next = await reserve(user.id, "PROXY", 1_000, later(HOUR_MS));

    expect(await prisma.usageHold.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({
      status: "EXPIRED",
    });
    expect((await freshWeek(user.id)).heldMicroUsd).toBe(next.amountMicroUsd);
  });

  it("expires overdue holds left in an earlier week", async () => {
    const user = await subscriber();
    const old = await reserve(user.id, "PROXY", 220_000);

    const next = await reserve(user.id, "CHAT", 3, later(WEEK_MS));

    expect(next.periodId).not.toBe(old.periodId);
    expect(
      await prisma.usagePeriod.findUniqueOrThrow({ where: { id: old.periodId } }),
    ).toMatchObject({ heldMicroUsd: 0n });
    expect((await prisma.usageHold.findUniqueOrThrow({ where: { id: old.id } })).status).toBe(
      "EXPIRED",
    );
  });

  it("records usage without blocking while billing is off", async () => {
    billing.enabled = false;
    const user = await createUser();
    await reserve(user.id, "CHAT", 3);
    const { id } = await freshWeek(user.id);
    await prisma.usagePeriod.update({
      where: { id },
      data: { usedMicroUsd: BigInt(weeklyBudgetMicroUsd(PLANS.MAX)) * 2n },
    });

    const hold = await reserve(user.id, "PROXY", 220_000);

    expect(hold.periodId).toBe(id);
    expect((await freshWeek(user.id)).budgetMicroUsd).toBe(BigInt(weeklyBudgetMicroUsd(PLANS.MAX)));
  });

  it("asks for a subscription when there is no week", async () => {
    const user = await createUser();

    await expect(reserve(user.id)).rejects.toMatchObject({
      status: 402,
      details: { code: "SUBSCRIPTION_REQUIRED" },
    });
    expect(await prisma.usagePeriod.count()).toBe(0);
  });

  it("asks to pay when an overdue subscription has no week yet", async () => {
    const user = await subscriber("PAST_DUE");

    await expect(reserve(user.id)).rejects.toMatchObject({
      status: 402,
      details: { code: "PAYMENT_OVERDUE" },
    });
  });

  it("keeps using the last week while the payment is overdue", async () => {
    const user = await subscriber();
    const { id } = await weekOf(user.id);
    await prisma.subscription.update({ where: { userId: user.id }, data: { status: "PAST_DUE" } });

    const hold = await reserve(user.id, "CHAT", 3, later(2 * WEEK_MS));

    expect(hold.periodId).toBe(id);
    expect(await prisma.usagePeriod.count()).toBe(1);
  });

  it("rejects a cost that is not a whole non-negative number", async () => {
    const user = await subscriber();

    for (const cost of [-1, 1.5, Number.NaN]) {
      await expect(reserve(user.id, "CHAT", cost)).rejects.toBeInstanceOf(RangeError);
    }
    expect(await prisma.usageHold.count()).toBe(0);
  });
});

describe("settleUsage", () => {
  it("charges the real cost divided by the share and frees the hold", async () => {
    const user = await subscriber();
    const hold = await reserve(user.id, "PROXY", 220_000);

    const entry = await settleUsage(hold.id, { costMicroUsd: 200_000, units: { seconds: 3600 } });

    expect(entry).toMatchObject({
      type: "DEBIT",
      kind: "PROXY",
      holdId: hold.id,
      periodId: hold.periodId,
      projectId: "p1",
      jobId: "j1",
      costMicroUsd: 200_000n,
      amountMicroUsd: BigInt(usageChargeMicroUsd("PROXY", 200_000)),
      usedAfterMicroUsd: 250_000n,
      units: { seconds: 3600 },
    });
    expect(await freshWeek(user.id)).toMatchObject({ usedMicroUsd: 250_000n, heldMicroUsd: 0n });
    expect((await prisma.usageHold.findUniqueOrThrow({ where: { id: hold.id } })).status).toBe(
      "SETTLED",
    );
  });

  it("charges AI at cost / 0.3", async () => {
    const user = await subscriber();
    const hold = await reserve(user.id, "CHAT", 3_000);

    const entry = await settleUsage(hold.id, { costMicroUsd: 3_000 });

    expect(entry.amountMicroUsd).toBe(10_000n);
  });

  it("charges once when the same result comes twice", async () => {
    const user = await subscriber();
    const hold = await reserve(user.id);

    const [first, second] = await Promise.all([
      settleUsage(hold.id, { costMicroUsd: 200_000 }),
      settleUsage(hold.id, { costMicroUsd: 200_000 }),
    ]);
    const third = await settleUsage(hold.id, { costMicroUsd: 999_999 });

    expect(second.id).toBe(first.id);
    expect(third.id).toBe(first.id);
    expect(await prisma.usageEntry.count()).toBe(1);
    expect(await freshWeek(user.id)).toMatchObject({ usedMicroUsd: 250_000n, heldMicroUsd: 0n });
  });

  it("still charges work that ended after its hold expired", async () => {
    const user = await subscriber();
    const hold = await reserve(user.id, "PROXY", 220_000);
    await reserve(user.id, "CHAT", 3, later(2 * HOUR_MS));

    await settleUsage(hold.id, { costMicroUsd: 220_000 });

    expect(await freshWeek(user.id)).toMatchObject({
      usedMicroUsd: 275_000n,
      heldMicroUsd: 10n,
    });
  });

  it("charges the week the work started in", async () => {
    const user = await subscriber();
    const hold = await reserve(user.id, "PROXY", 220_000, later(WEEK_MS - DAY_MS - 1));
    await reserve(user.id, "CHAT", 3, later(WEEK_MS));

    const entry = await settleUsage(hold.id, { costMicroUsd: 220_000 });

    expect(entry.periodId).toBe(hold.periodId);
    expect(
      await prisma.usagePeriod.findUniqueOrThrow({ where: { id: hold.periodId } }),
    ).toMatchObject({ usedMicroUsd: 275_000n, heldMicroUsd: 0n });
  });

  it("charges even past the limit, as the work is already done", async () => {
    const user = await subscriber();
    const hold = await reserve(user.id, "PROXY", 220_000);
    await useUpTo(user.id, BUDGET);

    const entry = await settleUsage(hold.id, { costMicroUsd: 220_000 });

    expect(entry.usedAfterMicroUsd).toBe(BUDGET + 275_000n);
  });

  it("refuses a hold that was released", async () => {
    const user = await subscriber();
    const hold = await reserve(user.id);
    await releaseUsage(hold.id);

    await expect(settleUsage(hold.id, { costMicroUsd: 1 })).rejects.toMatchObject({
      status: 409,
      details: { code: "USAGE_HOLD_RELEASED" },
    });
    expect(await prisma.usageEntry.count()).toBe(0);
  });

  it("answers 404 for an unknown hold", async () => {
    await expect(settleUsage("missing", { costMicroUsd: 1 })).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe("releaseUsage", () => {
  it("frees the held amount without charging", async () => {
    const user = await subscriber();
    const hold = await reserve(user.id);

    const released = await releaseUsage(hold.id);
    const again = await releaseUsage(hold.id);

    expect(released.status).toBe("RELEASED");
    expect(again.status).toBe("RELEASED");
    expect(await freshWeek(user.id)).toMatchObject({ usedMicroUsd: 0n, heldMicroUsd: 0n });
    expect(await prisma.usageEntry.count()).toBe(0);
  });

  it("leaves a settled hold as it is", async () => {
    const user = await subscriber();
    const hold = await reserve(user.id);
    await settleUsage(hold.id, { costMicroUsd: 220_000 });

    const result = await releaseUsage(hold.id);

    expect(result.status).toBe("SETTLED");
    expect(await freshWeek(user.id)).toMatchObject({ usedMicroUsd: 275_000n, heldMicroUsd: 0n });
  });

  it("answers 404 for an unknown hold", async () => {
    await expect(releaseUsage("missing")).rejects.toMatchObject({ status: 404 });
  });
});
