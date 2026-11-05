import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import type { SubscriptionStatus } from "@/server/generated/prisma/client";
import { getAccess } from "@/server/modules/access";
import {
  containerReserveMicroUsd,
  PLANS,
  weeklyBudgetMicroUsd,
  type PlanId,
} from "@/shared/constants/plans";
import { createUser, resetDatabase } from "@/test/db";
import { currentUsagePeriod, WEEK_MS, weekAt } from "./period";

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

const at = (ms: number) => new Date(ANCHOR.getTime() + ms);
const budgetOf = (planId: PlanId) => BigInt(weeklyBudgetMicroUsd(PLANS[planId]));

async function subscribe(userId: string, status: SubscriptionStatus, planId = "PLUS") {
  return prisma.subscription.upsert({
    where: { userId },
    create: {
      userId,
      stripeSubscriptionId: `sub_${userId}`,
      planId,
      interval: "MONTH",
      status,
      currentPeriodStart: ANCHOR,
      currentPeriodEnd: at(30 * DAY_MS),
      weekAnchorAt: ANCHOR,
    },
    update: { status, planId },
  });
}

async function periodOf(userId: string, now: Date) {
  const [user, subscription] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId } }),
    prisma.subscription.findUnique({ where: { userId } }),
  ]);
  return currentUsagePeriod({ userId, userCreatedAt: user.createdAt, subscription }, now);
}

const countPeriods = (userId: string) => prisma.usagePeriod.count({ where: { userId } });

beforeEach(async () => {
  billing.enabled = true;
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("weekAt", () => {
  it("starts the first week at the anchor", () => {
    expect(weekAt(ANCHOR, ANCHOR)).toEqual({ startsAt: ANCHOR, endsAt: at(WEEK_MS) });
    expect(weekAt(ANCHOR, at(WEEK_MS - 1)).startsAt).toEqual(ANCHOR);
  });

  it("moves to the next week exactly seven days later", () => {
    expect(weekAt(ANCHOR, at(WEEK_MS))).toEqual({
      startsAt: at(WEEK_MS),
      endsAt: at(2 * WEEK_MS),
    });
  });

  it("jumps over weeks nobody used", () => {
    expect(weekAt(ANCHOR, at(5 * WEEK_MS + 3 * DAY_MS)).startsAt).toEqual(at(5 * WEEK_MS));
  });
});

describe("currentUsagePeriod", () => {
  it("opens a week from the subscription anchor for an active subscriber", async () => {
    const user = await createUser();
    await subscribe(user.id, "ACTIVE");

    const period = await periodOf(user.id, at(2 * DAY_MS));

    expect(period).toMatchObject({
      startsAt: ANCHOR,
      endsAt: at(WEEK_MS),
      planId: "PLUS",
      budgetMicroUsd: budgetOf("PLUS"),
      containerReserveMicroUsd: BigInt(containerReserveMicroUsd(PLANS.PLUS)),
      usedMicroUsd: 0n,
      heldMicroUsd: 0n,
    });
  });

  it("opens a week during the trial", async () => {
    const user = await createUser();
    await subscribe(user.id, "TRIALING", "MAX");

    expect((await periodOf(user.id, at(DAY_MS)))?.budgetMicroUsd).toBe(budgetOf("MAX"));
  });

  it("keeps the same week for every call inside it", async () => {
    const user = await createUser();
    await subscribe(user.id, "ACTIVE");

    const first = await periodOf(user.id, at(DAY_MS));
    const second = await periodOf(user.id, at(6 * DAY_MS));

    expect(second?.id).toBe(first?.id);
    expect(await countPeriods(user.id)).toBe(1);
  });

  it("opens only the current week after weeks without use", async () => {
    const user = await createUser();
    await subscribe(user.id, "ACTIVE");
    await periodOf(user.id, at(DAY_MS));

    const later = await periodOf(user.id, at(3 * WEEK_MS + 2 * DAY_MS));

    expect(later?.startsAt).toEqual(at(3 * WEEK_MS));
    expect(later?.usedMicroUsd).toBe(0n);
    expect(await countPeriods(user.id)).toBe(2);
  });

  it("starts the next week with nothing used", async () => {
    const user = await createUser();
    await subscribe(user.id, "ACTIVE");
    const first = await periodOf(user.id, at(DAY_MS));
    await prisma.usagePeriod.update({
      where: { id: first!.id },
      data: { usedMicroUsd: 5_000_000n },
    });

    const next = await periodOf(user.id, at(WEEK_MS));

    expect(next?.id).not.toBe(first?.id);
    expect(next?.usedMicroUsd).toBe(0n);
  });

  it("opens one week when many requests arrive together", async () => {
    const user = await createUser();
    await subscribe(user.id, "ACTIVE");

    const periods = await Promise.all(
      Array.from({ length: 10 }, () => periodOf(user.id, at(DAY_MS))),
    );

    expect(new Set(periods.map((period) => period?.id)).size).toBe(1);
    expect(await countPeriods(user.id)).toBe(1);
  });

  it("does not open a new week while the payment is overdue", async () => {
    const user = await createUser();
    await subscribe(user.id, "ACTIVE");
    const last = await periodOf(user.id, at(DAY_MS));
    await prisma.usagePeriod.update({
      where: { id: last!.id },
      data: { usedMicroUsd: 1_000_000n },
    });
    await subscribe(user.id, "PAST_DUE");

    const period = await periodOf(user.id, at(WEEK_MS + DAY_MS));

    expect(period?.id).toBe(last?.id);
    expect(period?.usedMicroUsd).toBe(1_000_000n);
    expect(await countPeriods(user.id)).toBe(1);
  });

  it("has no week when the payment is overdue before any use", async () => {
    const user = await createUser();
    await subscribe(user.id, "PAST_DUE");

    expect(await periodOf(user.id, at(DAY_MS))).toBeNull();
    expect(await countPeriods(user.id)).toBe(0);
  });

  it.each<SubscriptionStatus>(["CANCELED", "INCOMPLETE", "INCOMPLETE_EXPIRED"])(
    "has no week for a %s subscription",
    async (status) => {
      const user = await createUser();
      await subscribe(user.id, status);

      expect(await periodOf(user.id, at(DAY_MS))).toBeNull();
      expect(await countPeriods(user.id)).toBe(0);
    },
  );

  it("has no week without a subscription or with an unknown plan", async () => {
    const user = await createUser();
    expect(await periodOf(user.id, at(DAY_MS))).toBeNull();

    await subscribe(user.id, "ACTIVE", "GOLD");
    expect(await periodOf(user.id, at(DAY_MS))).toBeNull();
    expect(await countPeriods(user.id)).toBe(0);
  });

  it("raises the budget at once on an upgrade and keeps what was used", async () => {
    const user = await createUser();
    await subscribe(user.id, "ACTIVE", "PLUS");
    const plus = await periodOf(user.id, at(DAY_MS));
    await prisma.usagePeriod.update({
      where: { id: plus!.id },
      data: { usedMicroUsd: 2_000_000n },
    });
    await subscribe(user.id, "ACTIVE", "PRO");

    const pro = await periodOf(user.id, at(2 * DAY_MS));

    expect(pro).toMatchObject({
      id: plus?.id,
      planId: "PRO",
      budgetMicroUsd: budgetOf("PRO"),
      containerReserveMicroUsd: BigInt(containerReserveMicroUsd(PLANS.PRO)),
      usedMicroUsd: 2_000_000n,
    });
  });

  it("keeps the higher budget until the week ends on a downgrade", async () => {
    const user = await createUser();
    await subscribe(user.id, "ACTIVE", "PRO");
    await periodOf(user.id, at(DAY_MS));
    await subscribe(user.id, "ACTIVE", "PLUS");

    const sameWeek = await periodOf(user.id, at(2 * DAY_MS));
    const nextWeek = await periodOf(user.id, at(WEEK_MS + DAY_MS));

    expect(sameWeek).toMatchObject({ planId: "PRO", budgetMicroUsd: budgetOf("PRO") });
    expect(nextWeek).toMatchObject({ planId: "PLUS", budgetMicroUsd: budgetOf("PLUS") });
  });

  describe("with billing off", () => {
    it("opens a Max week from the sign-up date", async () => {
      billing.enabled = false;
      const user = await createUser();
      await prisma.user.update({ where: { id: user.id }, data: { createdAt: ANCHOR } });

      const period = await periodOf(user.id, at(WEEK_MS + 3 * DAY_MS));

      expect(period).toMatchObject({
        startsAt: at(WEEK_MS),
        endsAt: at(2 * WEEK_MS),
        planId: "MAX",
        budgetMicroUsd: budgetOf("MAX"),
      });
    });
  });
});

describe("getAccess", () => {
  it("reads the usage of the current week", async () => {
    const user = await createUser();
    await subscribe(user.id, "ACTIVE");
    const now = at(DAY_MS);
    const period = await periodOf(user.id, now);
    await prisma.usagePeriod.update({
      where: { id: period!.id },
      data: { usedMicroUsd: period!.budgetMicroUsd },
    });

    const access = await getAccess(user.id, now);

    expect(access.usageShare).toBe(1);
    expect(access.canCreate).toBe(false);
  });

  it("opens the week on the first action", async () => {
    const user = await createUser();
    await subscribe(user.id, "ACTIVE");

    const access = await getAccess(user.id, at(DAY_MS));

    expect(access.canCreate).toBe(true);
    expect(await countPeriods(user.id)).toBe(1);
  });

  it("still opens a week with billing off and never blocks", async () => {
    billing.enabled = false;
    const user = await createUser();

    const access = await getAccess(user.id);

    expect(access.canCreate).toBe(true);
    expect(access.usageShare).toBe(0);
    expect(await countPeriods(user.id)).toBe(1);
  });
});
