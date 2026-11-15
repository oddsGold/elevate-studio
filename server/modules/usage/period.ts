import "server-only";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import type { AccessGrant, SubscriptionStatus } from "@/server/generated/prisma/client";
import { activeGrant } from "@/server/modules/grants";
import {
  containerReserveMicroUsd,
  PLAN_IDS,
  PLANS,
  weeklyBudgetMicroUsd,
  type PlanId,
} from "@/shared/constants/plans";

export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const UNLIMITED_PLAN: PlanId = "MAX";
const OPEN_STATUSES: SubscriptionStatus[] = ["TRIALING", "ACTIVE"];

export type UsageOwner = {
  userId: string;
  userCreatedAt: Date;
  subscription: {
    status: SubscriptionStatus;
    planId: string;
    weekAnchorAt: Date;
    unlimited?: boolean;
  } | null;
};

export type BillingOwner = UsageOwner & {
  storageUsedBytes: bigint;
  grant: AccessGrant | null;
};

function isPlanId(value: string): value is PlanId {
  return (PLAN_IDS as readonly string[]).includes(value);
}

export function weekAt(anchor: Date, now: Date) {
  const index = Math.floor((now.getTime() - anchor.getTime()) / WEEK_MS);
  const startsAt = new Date(anchor.getTime() + index * WEEK_MS);
  return { startsAt, endsAt: new Date(startsAt.getTime() + WEEK_MS) };
}

async function openWeek(userId: string, anchor: Date, planId: PlanId, now: Date) {
  const plan = PLANS[planId];
  const budgetMicroUsd = BigInt(weeklyBudgetMicroUsd(plan));
  const reserveMicroUsd = BigInt(containerReserveMicroUsd(plan));
  const { startsAt, endsAt } = weekAt(anchor, now);
  const where = { userId_startsAt: { userId, startsAt } };

  let period = await prisma.usagePeriod.findUnique({ where });
  if (!period) {
    await prisma.usagePeriod.createMany({
      data: {
        userId,
        startsAt,
        endsAt,
        planId,
        budgetMicroUsd,
        containerReserveMicroUsd: reserveMicroUsd,
      },
      skipDuplicates: true,
    });
    period = await prisma.usagePeriod.findUniqueOrThrow({ where });
  }

  if (period.budgetMicroUsd >= budgetMicroUsd) return period;

  await prisma.usagePeriod.updateMany({
    where: { id: period.id, budgetMicroUsd: { lt: budgetMicroUsd } },
    data: { planId, budgetMicroUsd, containerReserveMicroUsd: reserveMicroUsd },
  });
  return prisma.usagePeriod.findUniqueOrThrow({ where: { id: period.id } });
}

export async function billingOwnerOf(userId: string, now = new Date()): Promise<BillingOwner> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      email: true,
      emailVerified: true,
      createdAt: true,
      storageUsedBytes: true,
      subscription: { select: { status: true, planId: true, weekAnchorAt: true } },
    },
  });
  const grant = user.emailVerified ? await activeGrant(user.email, now) : null;

  return {
    userId,
    userCreatedAt: user.createdAt,
    storageUsedBytes: user.storageUsedBytes,
    grant,
    subscription: grant
      ? {
          status: "ACTIVE",
          planId: grant.planId,
          weekAnchorAt: grant.startsAt,
          unlimited: grant.unlimited,
        }
      : user.subscription,
  };
}

export async function currentUsagePeriod(owner: UsageOwner, now = new Date()) {
  if (!env.BILLING_ENABLED) {
    return openWeek(owner.userId, owner.userCreatedAt, UNLIMITED_PLAN, now);
  }

  const { subscription } = owner;
  if (!subscription || !isPlanId(subscription.planId)) return null;

  if (OPEN_STATUSES.includes(subscription.status)) {
    return openWeek(owner.userId, subscription.weekAnchorAt, subscription.planId, now);
  }

  if (subscription.status === "PAST_DUE") {
    return prisma.usagePeriod.findFirst({
      where: { userId: owner.userId, startsAt: { lte: now } },
      orderBy: { startsAt: "desc" },
    });
  }

  return null;
}
