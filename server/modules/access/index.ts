import "server-only";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import { currentUsagePeriod } from "@/server/modules/usage/period";
import { resolveAccess } from "./rules";

export { assertCanCreate, assertStorageAvailable, type Access } from "./rules";

export async function getAccess(userId: string, now = new Date()) {
  const [user, subscription] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { storageUsedBytes: true, createdAt: true },
    }),
    prisma.subscription.findUnique({
      where: { userId },
      select: { status: true, planId: true, weekAnchorAt: true },
    }),
  ]);
  const usage = await currentUsagePeriod(
    { userId, userCreatedAt: user.createdAt, subscription },
    now,
  );

  return resolveAccess({
    billingEnabled: env.BILLING_ENABLED,
    subscription,
    usage,
    storageUsedBytes: user.storageUsedBytes,
  });
}
