import "server-only";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import type { Subscription } from "@/server/generated/prisma/client";
import { conflict, notFound, unprocessable } from "@/server/http/errors";
import { BILLING, PLAN_IDS, type PlanId } from "@/shared/constants/plans";
import { billingAvailable } from "./account";
import type { BillingInterval } from "./catalog";
import type { ManageApi, WhopPaymentStatus, WhopReceipt } from "./manage";
import { PLAN_CHANGE, syncWhopMembership } from "./sync";
import { whopManageApi, whopVariantId } from "./whop";

const DAY_MS = 24 * 60 * 60 * 1000;
const RECENT_CHANGE_MS = 60 * 60 * 1000;
const RETRY_EVERY_MS = DAY_MS;

export type PlanChangeApi = ManageApi;

export type PlanOffer = { planId: PlanId; interval: BillingInterval };

export type PlanChangeResult =
  | { status: "changed" }
  | { status: "pending" }
  | { status: "action"; url: string }
  | { status: "failed"; message: string };

function planChangeApi() {
  if (!billingAvailable()) throw unprocessable("Payments are not available yet");
  return whopManageApi();
}

function changeReturnUrl() {
  return new URL("/billing?change=done", env.BETTER_AUTH_URL).toString();
}

function isPlanId(value: string | null): value is PlanId {
  return Boolean(value) && (PLAN_IDS as readonly string[]).includes(value as string);
}

function pendingOffer(subscription: Subscription): PlanOffer | null {
  if (!isPlanId(subscription.pendingPlanId) || !subscription.pendingInterval) return null;
  return { planId: subscription.pendingPlanId, interval: subscription.pendingInterval };
}

function sameOffer(subscription: Subscription, offer: PlanOffer) {
  return subscription.planId === offer.planId && subscription.interval === offer.interval;
}

function changeIsDue(subscription: Subscription, now: Date) {
  return Boolean(subscription.pendingFrom && subscription.pendingFrom <= now);
}

async function changingUser(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { whopMemberId: true, whopPaymentMethodId: true, subscription: true },
  });
  const subscription = user.subscription;
  if (!subscription || !["TRIALING", "ACTIVE", "PAST_DUE"].includes(subscription.status)) {
    throw notFound("Subscription");
  }
  return { ...user, subscription };
}

async function savedCard(
  user: { whopMemberId: string | null; whopPaymentMethodId: string | null },
  api: PlanChangeApi,
) {
  if (!user.whopMemberId) throw unprocessable("No card on file", { code: "NO_CARD" });
  if (user.whopPaymentMethodId) {
    return { memberId: user.whopMemberId, paymentMethodId: user.whopPaymentMethodId };
  }
  const cards = await api.listCards(user.whopMemberId);
  const latest = cards.sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  if (!latest) throw unprocessable("No card on file", { code: "NO_CARD" });
  return { memberId: user.whopMemberId, paymentMethodId: latest.id };
}

function redirectUrl(action: WhopPaymentStatus["next_action"]) {
  if (action?.type !== "redirect" || !action.data || typeof action.data !== "object") return null;
  const url = (action.data as { url?: unknown }).url;
  return typeof url === "string" && url ? url : null;
}

function resultOf(status: WhopPaymentStatus, buyerPresent: boolean): PlanChangeResult {
  if (status.status === "succeeded") return { status: "changed" };
  if (status.status === "canceled") {
    return { status: "failed", message: status.last_payment_error?.message ?? "Payment canceled" };
  }
  if (status.status === "requires_action") {
    const url = redirectUrl(status.next_action);
    if (buyerPresent && url) return { status: "action", url };
    return { status: "failed", message: "Your bank asked to confirm the payment" };
  }
  if (status.status === "requires_confirmation" && status.last_payment_error) {
    return {
      status: "failed",
      message: status.last_payment_error.message ?? "The payment didn't go through",
    };
  }
  return { status: "pending" };
}

async function applyPaidChange(paymentId: string, api: PlanChangeApi) {
  const payment = await api.retrievePayment(paymentId);
  if (!payment.membership_id) return { status: "pending" } as const;
  const synced = await syncWhopMembership(payment.membership_id, api);
  return synced.outcome === "synced"
    ? ({ status: "changed" } as const)
    : ({ status: "pending" } as const);
}

async function charge(
  userId: string,
  offer: PlanOffer,
  trial: boolean,
  buyerPresent: boolean,
  api: PlanChangeApi,
) {
  const user = await changingUser(userId);
  const card = await savedCard(user, api);
  const returnUrl = changeReturnUrl();
  const onSession = buyerPresent && returnUrl.startsWith("https:");
  return api.chargeSavedCard({
    account_id: api.accountId,
    member_id: card.memberId,
    payment_method_id: card.paymentMethodId,
    variant_id: whopVariantId({ ...offer, trial }),
    metadata: {
      elevate_user_id: userId,
      elevate_purpose: PLAN_CHANGE,
      elevate_plan: offer.planId,
      elevate_interval: offer.interval,
    },
    off_session: !onSession,
    return_url: onSession ? returnUrl : undefined,
  });
}

async function settle(paymentId: string, buyerPresent: boolean, api: PlanChangeApi) {
  const result = resultOf(await api.paymentStatus(paymentId), buyerPresent);
  return result.status === "changed" ? applyPaidChange(paymentId, api) : result;
}

export async function changePlanNow(
  userId: string,
  offer: PlanOffer,
  api: PlanChangeApi = planChangeApi(),
  now = new Date(),
): Promise<PlanChangeResult> {
  const { subscription } = await changingUser(userId);
  const owed = pendingOffer(subscription);
  if (subscription.status === "PAST_DUE" && !owed) {
    throw unprocessable("Pay the failed payment first: change your card on the Billing page", {
      code: "PAYMENT_PAST_DUE",
    });
  }
  if (sameOffer(subscription, offer) && !(owed && changeIsDue(subscription, now))) {
    throw conflict("You are already on this plan", { code: "SAME_PLAN" });
  }

  const trial = subscription.status === "TRIALING";
  const payment = await charge(userId, offer, trial, true, api);
  return settle(payment.id, true, api);
}

export async function payDueChange(
  userId: string,
  api: PlanChangeApi = planChangeApi(),
  now = new Date(),
) {
  const { subscription } = await changingUser(userId);
  const owed = pendingOffer(subscription);
  if (!owed || !changeIsDue(subscription, now)) throw notFound("Plan change");
  const claimed = await prisma.subscription.updateMany({
    where: { id: subscription.id, pendingAttemptAt: subscription.pendingAttemptAt },
    data: { pendingAttemptAt: now },
  });
  if (!claimed.count) {
    throw conflict("The payment is already being made", { code: "PAYMENT_IN_PROGRESS" });
  }
  return changePlanNow(userId, owed, api, now);
}

export async function schedulePlanChange(
  userId: string,
  offer: PlanOffer,
  api: PlanChangeApi = planChangeApi(),
) {
  const { subscription } = await changingUser(userId);
  if (subscription.status !== "ACTIVE") {
    throw unprocessable("This change can only start right away", { code: "CHANGE_NOW_ONLY" });
  }
  if (sameOffer(subscription, offer)) {
    throw conflict("You are already on this plan", { code: "SAME_PLAN" });
  }
  if (!subscription.cancelAtPeriodEnd) {
    await api.setCancelAtPeriodEnd(subscription.providerSubscriptionId, true);
  }
  await prisma.subscription.update({
    where: { id: subscription.id },
    data: {
      pendingPlanId: offer.planId,
      pendingInterval: offer.interval,
      pendingFrom: subscription.currentPeriodEnd,
      pendingPaymentId: null,
      pendingAttemptAt: null,
    },
  });
  await syncWhopMembership(subscription.providerSubscriptionId, api);
}

export async function cancelPlanChange(userId: string, api: PlanChangeApi = planChangeApi()) {
  const { subscription } = await changingUser(userId);
  if (!subscription.pendingPlanId) return;
  if (changeIsDue(subscription, new Date())) {
    throw unprocessable("Your current plan has already ended", { code: "CHANGE_STARTED" });
  }
  await api.setCancelAtPeriodEnd(subscription.providerSubscriptionId, false);
  await clearPlanChange(subscription.id);
  await syncWhopMembership(subscription.providerSubscriptionId, api);
}

export async function clearPlanChange(subscriptionId: string) {
  await prisma.subscription.update({
    where: { id: subscriptionId },
    data: {
      pendingPlanId: null,
      pendingInterval: null,
      pendingFrom: null,
      pendingPaymentId: null,
      pendingAttemptAt: null,
    },
  });
}

function ownChange(payment: WhopReceipt, userId: string) {
  return (
    payment.metadata?.elevate_user_id === userId &&
    payment.metadata?.elevate_purpose === PLAN_CHANGE
  );
}

export async function finishPlanChange(
  userId: string,
  api: PlanChangeApi = planChangeApi(),
  now = new Date(),
): Promise<PlanChangeResult> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { whopMemberId: true },
  });
  if (!user.whopMemberId) throw notFound("Plan change");
  const latest = (await api.listMemberPayments(user.whopMemberId))
    .filter((payment) => ownChange(payment, userId))
    .filter((payment) => now.getTime() - Date.parse(payment.created_at) < RECENT_CHANGE_MS)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  if (!latest) throw notFound("Plan change");
  return settle(latest.id, true, api);
}

async function markFailed(subscription: Subscription, now: Date) {
  const pastDueSince = subscription.pastDueSince ?? subscription.pendingFrom ?? now;
  if (now.getTime() - pastDueSince.getTime() >= BILLING.paymentRetryDays * DAY_MS) {
    await prisma.subscription.update({
      where: { id: subscription.id },
      data: {
        status: "CANCELED",
        endedAt: now,
        filesDeleteAt: new Date(now.getTime() + BILLING.filesKeptDays * DAY_MS),
        pastDueSince,
        pendingPlanId: null,
        pendingInterval: null,
        pendingFrom: null,
        pendingPaymentId: null,
        pendingAttemptAt: null,
      },
    });
    return "ended" as const;
  }
  await prisma.subscription.update({
    where: { id: subscription.id },
    data: { status: "PAST_DUE", pastDueSince },
  });
  return "past due" as const;
}

export async function chargeDueChange(
  subscription: Subscription,
  api: PlanChangeApi,
  now = new Date(),
  { force = false } = {},
) {
  const offer = pendingOffer(subscription);
  if (!offer || !changeIsDue(subscription, now)) return "not due" as const;

  if (subscription.pendingPaymentId) {
    const result = resultOf(await api.paymentStatus(subscription.pendingPaymentId), false);
    if (result.status === "changed") {
      return (await applyPaidChange(subscription.pendingPaymentId, api)).status;
    }
    if (result.status === "pending") return "pending" as const;
    const outcome = await markFailed(subscription, now);
    if (outcome === "ended") return outcome;
  }

  const lastTry = subscription.pendingAttemptAt?.getTime() ?? 0;
  if (!force && now.getTime() - lastTry < RETRY_EVERY_MS) return "waiting" as const;

  const claimed = await prisma.subscription.updateMany({
    where: {
      id: subscription.id,
      pendingAttemptAt: subscription.pendingAttemptAt,
      pendingPaymentId: subscription.pendingPaymentId,
    },
    data: { pendingAttemptAt: now },
  });
  if (!claimed.count) return "busy" as const;

  const payment = await charge(subscription.userId, offer, false, false, api);
  await prisma.subscription.update({
    where: { id: subscription.id },
    data: { pendingPaymentId: payment.id },
  });
  const result = resultOf(await api.paymentStatus(payment.id), false);
  if (result.status === "changed") return (await applyPaidChange(payment.id, api)).status;
  if (result.status === "failed")
    return markFailed({ ...subscription, pendingAttemptAt: now }, now);
  return "pending" as const;
}

export async function chargeDueChanges(
  api: PlanChangeApi | null = billingAvailable() ? whopManageApi() : null,
  now = new Date(),
) {
  if (!api) return { checked: 0, results: {} };
  const due = await prisma.subscription.findMany({
    where: { pendingPlanId: { not: null }, pendingFrom: { lte: now } },
    take: 100,
  });
  const results: Record<string, string> = {};
  for (const subscription of due) {
    try {
      results[subscription.id] = await chargeDueChange(subscription, api, now);
    } catch (err) {
      console.error("Plan change charge failed:", subscription.id, err);
      results[subscription.id] = "error";
    }
  }
  return { checked: due.length, results };
}
