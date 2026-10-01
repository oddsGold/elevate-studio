import "server-only";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import { resolveAccess } from "./rules";

export { assertCanCreate, assertStorageAvailable, type Access } from "./rules";

export async function getAccess(userId: string, now = new Date()) {
  const [user, subscription, usage] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { storageUsedBytes: true } }),
    prisma.subscription.findUnique({
      where: { userId },
      select: { status: true, planId: true },
    }),
    prisma.usagePeriod.findFirst({
      where: { userId, startsAt: { lte: now }, endsAt: { gt: now } },
      select: { usedMicroUsd: true, budgetMicroUsd: true },
    }),
  ]);

  return resolveAccess({
    billingEnabled: env.BILLING_ENABLED,
    subscription,
    usage,
    storageUsedBytes: user.storageUsedBytes,
  });
}
