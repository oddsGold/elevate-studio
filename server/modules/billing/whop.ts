import "server-only";
import { WhopClient, WhopEnvironment, WhopError } from "@whop/sdk";
import { env } from "@/server/env";
import type { SubscriptionStatus } from "@/server/generated/prisma/client";
import type { BillingApi } from "./account";
import type { ManageApi } from "./manage";
import type { PlanId } from "@/shared/constants/plans";
import {
  catalogOffers,
  resetEnvKey,
  variantEnvKey,
  type CatalogApi,
  type CatalogOffer,
} from "./catalog";
import type { SyncApi } from "./sync";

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
    async memberIdsByEmail(email) {
      const wanted = email.toLowerCase();
      const ids: string[] = [];
      for await (const member of await client.members.list({
        account_id: config.accountId,
        query: email,
      })) {
        if (member.email?.toLowerCase() === wanted) ids.push(member.id);
      }
      return ids;
    },
  };
}

export function isAlreadyTerminated(err: unknown) {
  if (!(err instanceof WhopError) || err.statusCode !== 400) return false;
  const message = (err.body as { error?: { message?: unknown } } | undefined)?.error?.message;
  return typeof message === "string" && /already been terminated/i.test(message);
}

export function isWhopNotFound(err: unknown) {
  return err instanceof WhopError && err.statusCode === 404;
}

export function isWhopConflict(err: unknown) {
  return err instanceof WhopError && err.statusCode === 409;
}

export function whopDeclineMessage(err: unknown) {
  if (!(err instanceof WhopError) || err.statusCode !== 400) return null;
  const message = (err.body as { error?: { message?: unknown } } | undefined)?.error?.message;
  return typeof message === "string" && message ? message : null;
}

export function whopSyncApi(config = whopConfig()): SyncApi {
  const client = whopClient(config);
  return {
    retrieveMembership: (id) => client.memberships.retrieve({ id }),
    retrievePayment: (id) => client.payments.retrieve({ id }),
    async cancelMembership(id) {
      try {
        await client.memberships.cancel({ id, cancel_at_period_end: false });
      } catch (err) {
        if (!isAlreadyTerminated(err)) throw err;
      }
    },
    async listMembershipPayments(id) {
      const payments = [];
      for await (const payment of await client.payments.list({ membership_id: id })) {
        payments.push(payment);
      }
      return payments;
    },
    async refundPayment(id, options = {}) {
      await client.payments.refund({
        id,
        ...(options.amount !== undefined && { partial_amount: options.amount }),
        ...(options.metadata && { metadata: options.metadata }),
      });
    },
    async setMembershipPeriodEnd(id, periodEnd) {
      await client.memberships.update({ id, current_period_end: periodEnd.toISOString() });
    },
    async cardFingerprints(membership) {
      if (!membership.member_id) return [];
      const used = new Set<string>();
      for await (const payment of await client.payments.list({ membership_id: membership.id })) {
        if (payment.payment_method_id) used.add(payment.payment_method_id);
      }
      const fingerprints: string[] = [];
      for await (const method of await client.paymentMethods.list({
        member_id: membership.member_id,
      })) {
        if (used.size && !used.has(method.id)) continue;
        if ("card" in method && method.card?.fingerprint)
          fingerprints.push(method.card.fingerprint);
      }
      return fingerprints;
    },
  };
}

export function whopManageApi(config = whopConfig()): ManageApi {
  const client = whopClient(config);
  return {
    ...whopSyncApi(config),
    accountId: config.accountId,
    environment: config.environment,
    async setCancelAtPeriodEnd(id, cancel) {
      if (cancel) await client.memberships.cancel({ id, cancel_at_period_end: true });
      else await client.memberships.update({ id, cancel_at_period_end: false });
    },
    async listMemberPayments(memberId) {
      const payments = [];
      for await (const payment of await client.payments.list({
        account_id: config.accountId,
        member_id: memberId,
      })) {
        payments.push(payment);
      }
      return payments;
    },
    retrieveReceipt: (id) => client.payments.retrieve({ id }),
    receiptPdfUrl: async (id) => (await client.payments.generatePdf({ id })).url,
    async retryPayment(id) {
      await client.payments.retry({ id });
    },
    async listCards(memberId) {
      const cards = [];
      for await (const method of await client.paymentMethods.list({ member_id: memberId })) {
        if ("card" in method) cards.push(method);
      }
      return cards;
    },
    createCardSetup: (body) => client.checkoutConfigurations.create(body),
    retrieveSetupIntent: (id) => client.setupIntents.retrieve({ id }),
    async recentSetupIntents(accountId) {
      const page = await client.setupIntents.list({
        account_id: accountId,
        order: "created_at",
        direction: "desc",
        first: 20,
      });
      return page.data;
    },
    async setMembershipCard(id, paymentMethodId) {
      await client.memberships.update({ id, payment_method_id: paymentMethodId });
    },
    chargeSavedCard: (body) => client.payments.create(body),
    paymentStatus: async (id) => await client.payments.retrieveStatus({ payment_id: id }),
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

export function whopResetVariantId(planId: PlanId, source: Partial<Record<string, unknown>> = env) {
  const value = source[resetEnvKey(planId)];
  return typeof value === "string" && value ? value : null;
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
