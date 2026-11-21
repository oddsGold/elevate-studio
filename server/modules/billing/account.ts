import "server-only";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import type { SubscriptionStatus } from "@/server/generated/prisma/client";
import { conflict, notFound, unprocessable } from "@/server/http/errors";
import { billingOwnerOf } from "@/server/modules/usage/period";
import type { PlanId } from "@/shared/constants/plans";
import type { BillingInterval } from "./catalog";
import { whopBillingApi, whopVariantId } from "./whop";

const OPEN_STATUSES: SubscriptionStatus[] = ["TRIALING", "ACTIVE", "PAST_DUE"];

export type BillingApi = {
  accountId: string;
  environment: "sandbox" | "production";
  createCheckout(body: {
    account_id: string;
    variant_id: string;
    metadata: Record<string, string>;
    redirect_url?: string;
  }): Promise<{ id: string }>;
  manageUrl(membershipId: string): Promise<string | null>;
  memberIdsByEmail(email: string): Promise<string[]>;
};

export function billingAvailable() {
  return Boolean(env.WHOP_API_KEY && env.WHOP_ENVIRONMENT && env.WHOP_ACCOUNT_ID);
}

function billingApi() {
  if (!billingAvailable()) throw unprocessable("Payments are not available yet");
  return whopBillingApi();
}

export type CheckoutStart = {
  checkoutId: string;
  environment: "sandbox" | "production";
  returnUrl: string;
  trial: boolean;
};

function checkoutReturnUrl() {
  return new URL("/billing?checkout=done", env.BETTER_AUTH_URL).toString();
}

export async function getBillingAccount(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      email: true,
      subscription: true,
      trialClaim: { select: { deniedAt: true } },
    },
  });
  const subscription = user.subscription;
  return {
    email: user.email,
    subscription,
    subscribed: Boolean(subscription && OPEN_STATUSES.includes(subscription.status)),
    trialAvailable: !user.trialClaim && !subscription,
    trialRefused: Boolean(user.trialClaim?.deniedAt) && !subscription,
  };
}

async function trialUsedByWhopBuyer(userId: string, email: string, api: BillingApi) {
  const memberIds = await api.memberIdsByEmail(email).catch((err: unknown) => {
    console.error("Whop member lookup failed:", err);
    return [];
  });
  if (!memberIds.length) return false;
  const claim = await prisma.trialClaim.findFirst({
    where: { userId: { not: userId }, whopMemberId: { in: memberIds } },
    select: { userId: true },
  });
  return Boolean(claim);
}

export async function mustChoosePlan(userId: string) {
  if (!env.BILLING_ENABLED) return false;
  const owner = await billingOwnerOf(userId);
  return !owner.subscription;
}

export async function startCheckout(
  userId: string,
  offer: { planId: PlanId; interval: BillingInterval },
  api: BillingApi = billingApi(),
): Promise<CheckoutStart> {
  const account = await getBillingAccount(userId);
  if (account.subscribed) {
    throw conflict("You already have a subscription", { code: "SUBSCRIPTION_EXISTS" });
  }

  const trial = account.trialAvailable && !(await trialUsedByWhopBuyer(userId, account.email, api));
  const returnUrl = checkoutReturnUrl();
  const checkout = await api.createCheckout({
    account_id: api.accountId,
    variant_id: whopVariantId({ ...offer, trial }),
    metadata: {
      elevate_user_id: userId,
      elevate_plan: offer.planId,
      elevate_interval: offer.interval,
    },
    redirect_url: returnUrl.startsWith("https:") ? returnUrl : undefined,
  });
  return {
    checkoutId: checkout.id,
    environment: api.environment,
    returnUrl,
    trial,
  };
}

export async function manageBillingUrl(userId: string, api: BillingApi = billingApi()) {
  const subscription = await prisma.subscription.findUnique({
    where: { userId },
    select: { providerSubscriptionId: true },
  });
  if (!subscription) throw notFound("Subscription");

  const url = await api.manageUrl(subscription.providerSubscriptionId);
  if (!url) throw unprocessable("The billing portal is not available for this subscription");
  return url;
}
