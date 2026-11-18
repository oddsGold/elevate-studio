import "server-only";
import { WhopClient, WhopEnvironment } from "@whop/sdk";
import { env } from "@/server/env";
import type { SubscriptionStatus } from "@/server/generated/prisma/client";
import { PLAN_IDS, type PlanId } from "@/shared/constants/plans";
import { BILLING_INTERVALS, variantEnvKey, type BillingInterval, type CatalogApi } from "./catalog";

export type WhopConfig = {
  apiKey: string;
  environment: "sandbox" | "production";
  accountId: string;
};

export function whopConfig(): WhopConfig {
  if (!env.WHOP_API_KEY || !env.WHOP_ENVIRONMENT || !env.WHOP_ACCOUNT_ID) {
    throw new Error(
      "Whop is not configured: set WHOP_API_KEY, WHOP_ENVIRONMENT and WHOP_ACCOUNT_ID",
    );
  }
  return {
    apiKey: env.WHOP_API_KEY,
    environment: env.WHOP_ENVIRONMENT,
    accountId: env.WHOP_ACCOUNT_ID,
  };
}

export function whopClient(config = whopConfig()) {
  return new WhopClient({
    token: config.apiKey,
    environment:
      config.environment === "production" ? WhopEnvironment.Production : WhopEnvironment.Sandbox,
  });
}

export function whopCatalogApi(client: WhopClient): CatalogApi {
  return {
    async *listProducts(accountId) {
      yield* await client.products.list({ account_id: accountId });
    },
    createProduct: (body) => client.products.create(body),
    async *listVariants(accountId, productId) {
      yield* await client.variants.list({ account_id: accountId, product_ids: [productId] });
    },
    createVariant: (body) => client.variants.create(body),
  };
}

export type WhopVariants = Record<PlanId, Record<BillingInterval, string | undefined>>;

export function whopVariants(source: Partial<Record<string, unknown>> = env): WhopVariants {
  const idOf = (planId: PlanId, interval: BillingInterval) => {
    const value = source[variantEnvKey(planId, interval)];
    return typeof value === "string" && value ? value : undefined;
  };
  return Object.fromEntries(
    PLAN_IDS.map((planId) => [
      planId,
      Object.fromEntries(BILLING_INTERVALS.map((interval) => [interval, idOf(planId, interval)])),
    ]),
  ) as WhopVariants;
}

export function whopVariantId(
  planId: PlanId,
  interval: BillingInterval,
  variants = whopVariants(),
) {
  const id = variants[planId][interval];
  if (!id) throw new Error(`${variantEnvKey(planId, interval)} is not set`);
  return id;
}

export function planOfWhopVariant(variantId: string, variants = whopVariants()) {
  for (const planId of PLAN_IDS) {
    for (const interval of BILLING_INTERVALS) {
      if (variants[planId][interval] === variantId) return { planId, interval };
    }
  }
  return null;
}

const WHOP_STATUSES: Record<string, SubscriptionStatus> = {
  trialing: "TRIALING",
  active: "ACTIVE",
  past_due: "PAST_DUE",
  unresolved: "PAST_DUE",
  canceled: "CANCELED",
  expired: "EXPIRED",
  completed: "EXPIRED",
};

export function subscriptionStatusFromWhop(status: string): SubscriptionStatus {
  const mapped = WHOP_STATUSES[status];
  if (!mapped) throw new Error(`Unknown Whop membership status: ${status}`);
  return mapped;
}
