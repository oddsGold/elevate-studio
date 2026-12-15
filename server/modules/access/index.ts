import "server-only";
import { env } from "@/server/env";
import { assertNotBlocked } from "@/server/modules/accounts";
import { billingOwnerOf, currentUsagePeriod } from "@/server/modules/usage/period";
import { assertProjectAccess, projectAccessOf, resolveAccess, type ProjectAction } from "./rules";

export { assertCanCreate, assertStorageAvailable, type Access, type ProjectAction } from "./rules";

export async function getAccess(userId: string, now = new Date()) {
  await assertNotBlocked(userId, now);
  const owner = await billingOwnerOf(userId, now);
  const usage = await currentUsagePeriod(owner, now);

  return resolveAccess({
    billingEnabled: env.BILLING_ENABLED,
    subscription: owner.subscription,
    usage,
    storageUsedBytes: owner.storageUsedBytes,
  });
}

export async function assertProjectAction(userId: string, action: ProjectAction, now = new Date()) {
  await assertNotBlocked(userId, now);
  if (!env.BILLING_ENABLED) return;
  const owner = await billingOwnerOf(userId, now);
  assertProjectAccess(
    projectAccessOf({ billingEnabled: true, subscription: owner.subscription }),
    action,
  );
}
