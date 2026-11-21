import { PLAN_IDS, PLANS, type Plan, type PlanId } from "@/shared/constants/plans";
import { payloadTooLarge, paymentRequired } from "@/server/http/errors";

export type SubscriptionStatus = "TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELED" | "EXPIRED";

export type AccessInput = {
  billingEnabled: boolean;
  subscription: { status: SubscriptionStatus; planId: string; unlimited?: boolean } | null;
  usage: { usedMicroUsd: bigint; budgetMicroUsd: bigint } | null;
  storageUsedBytes: bigint;
};

export type Access = {
  plan: Plan | null;
  status: SubscriptionStatus | "NONE";
  canOpenEditor: boolean;
  canCreate: boolean;
  unlimited: boolean;
  usageShare: number;
  storage: { usedBytes: bigint; quotaBytes: bigint };
};

const UNLIMITED_PLAN: PlanId = "MAX";
const EDITOR_STATUSES: SubscriptionStatus[] = ["TRIALING", "ACTIVE", "PAST_DUE"];
const CREATE_STATUSES: SubscriptionStatus[] = ["TRIALING", "ACTIVE"];

function isPlanId(value: string): value is PlanId {
  return (PLAN_IDS as readonly string[]).includes(value);
}

function usageShareOf(usage: AccessInput["usage"]) {
  if (!usage || usage.budgetMicroUsd <= 0n) return 0;
  return Number(usage.usedMicroUsd) / Number(usage.budgetMicroUsd);
}

export function resolveAccess(input: AccessInput): Access {
  const subscription = input.billingEnabled
    ? input.subscription
    : { status: "ACTIVE" as const, planId: UNLIMITED_PLAN };

  const plan = subscription && isPlanId(subscription.planId) ? PLANS[subscription.planId] : null;
  const status = plan && subscription ? subscription.status : "NONE";
  const unlimited = status === "ACTIVE" && Boolean(subscription?.unlimited);
  const usageShare = input.billingEnabled && !unlimited ? usageShareOf(input.usage) : 0;

  return {
    plan,
    status,
    canOpenEditor: status !== "NONE" && EDITOR_STATUSES.includes(status),
    canCreate: status !== "NONE" && CREATE_STATUSES.includes(status) && usageShare < 1,
    unlimited,
    usageShare,
    storage: {
      usedBytes: input.storageUsedBytes,
      quotaBytes: BigInt(plan?.storageBytes ?? 0),
    },
  };
}

export function assertCanCreate(access: Access) {
  if (access.canCreate) return;
  if (access.status === "PAST_DUE") {
    throw paymentRequired("Payment is overdue", { code: "PAYMENT_OVERDUE" });
  }
  if (access.status === "TRIALING" || access.status === "ACTIVE") {
    throw paymentRequired("Weekly usage limit reached", { code: "USAGE_LIMIT_REACHED" });
  }
  throw paymentRequired("Subscription required", { code: "SUBSCRIPTION_REQUIRED" });
}

export type ProjectAction = "read" | "write" | "remove";
export type ProjectAccess = "edit" | "read" | "none";

export function projectAccessOf(
  input: Pick<AccessInput, "billingEnabled" | "subscription">,
): ProjectAccess {
  if (!input.billingEnabled) return "edit";
  const subscription = input.subscription;
  if (!subscription || !isPlanId(subscription.planId)) return "none";
  return EDITOR_STATUSES.includes(subscription.status) ? "edit" : "read";
}

export function assertProjectAccess(access: ProjectAccess, action: ProjectAction) {
  if (access === "edit") return;
  if (access === "none") {
    throw paymentRequired("Subscription required", { code: "SUBSCRIPTION_REQUIRED" });
  }
  if (action === "write") {
    throw paymentRequired("Subscription ended", { code: "SUBSCRIPTION_ENDED" });
  }
}

export function assertStorageAvailable(access: Access, bytes: bigint) {
  assertCanCreate(access);
  if (access.unlimited) return;
  const free = access.storage.quotaBytes - access.storage.usedBytes;
  if (bytes > free) {
    throw payloadTooLarge("Storage quota exceeded", {
      code: "STORAGE_QUOTA_EXCEEDED",
      quotaBytes: access.storage.quotaBytes.toString(),
      usedBytes: access.storage.usedBytes.toString(),
    });
  }
}
