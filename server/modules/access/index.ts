import "server-only";
import { env } from "@/server/env";
import { billingOwnerOf, currentUsagePeriod } from "@/server/modules/usage/period";
import { resolveAccess } from "./rules";

export { assertCanCreate, assertStorageAvailable, type Access } from "./rules";

export async function getAccess(userId: string, now = new Date()) {
  const owner = await billingOwnerOf(userId, now);
  const usage = await currentUsagePeriod(owner, now);

  return resolveAccess({
    billingEnabled: env.BILLING_ENABLED,
    subscription: owner.subscription,
    usage,
    storageUsedBytes: owner.storageUsedBytes,
  });
}
