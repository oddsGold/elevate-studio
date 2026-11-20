import "server-only";
import { WhopClient, WhopEnvironment } from "@whop/sdk";
import { env } from "@/server/env";
import type { SubscriptionStatus } from "@/server/generated/prisma/client";
import type { BillingApi } from "./account";
import { catalogOffers, variantEnvKey, type CatalogApi, type CatalogOffer } from "./catalog";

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

export function whopBillingApi(config = whopConfig()): BillingApi {
  const client = whopClient(config);
  return {
    accountId: config.accountId,
    environment: config.environment,
    createCheckout: (body) => client.checkoutConfigurations.create(body),
    manageUrl: async (membershipId) =>
      (await client.memberships.retrieve({ id: membershipId })).manage_url,
  };
}

export type WhopVariant = CatalogOffer & { variantId: string | undefined };

export function whopVariants(source: Partial<Record<string, unknown>> = env): WhopVariant[] {
  return catalogOffers().map((offer) => {
    const value = source[variantEnvKey(offer)];
    return { ...offer, variantId: typeof value === "string" && value ? value : undefined };
  });
}

export function whopVariantId(offer: CatalogOffer, variants = whopVariants()) {
  const id = variants.find(
    (variant) =>
      variant.planId === offer.planId &&
      variant.interval === offer.interval &&
      variant.trial === offer.trial,
  )?.variantId;
  if (!id) throw new Error(`${variantEnvKey(offer)} is not set`);
  return id;
}

export function planOfWhopVariant(
  variantId: string,
  variants = whopVariants(),
): CatalogOffer | null {
  const variant = variants.find((candidate) => candidate.variantId === variantId);
  return variant
    ? { planId: variant.planId, interval: variant.interval, trial: variant.trial }
    : null;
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
