import "server-only";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import type { Subscription, SubscriptionStatus } from "@/server/generated/prisma/client";
import { badRequest, notFound, unprocessable } from "@/server/http/errors";
import { billingAvailable } from "./account";
import { chargeDueChange, clearPlanChange } from "./plan-change";
import { chargeOutcome } from "./saved-card";
import { syncWhopMembership, type SyncApi } from "./sync";
import { isWhopConflict, whopDeclineMessage, whopManageApi } from "./whop";

const OPEN_STATUSES: SubscriptionStatus[] = ["TRIALING", "ACTIVE", "PAST_DUE"];
const RECENT_SETUP_MS = 60 * 60 * 1000;

export type WhopMoney = { currency: string; amount: string };

export type WhopReceipt = {
  id: string;
  status: string | null;
  substatus: string | null;
  membership_id: string | null;
  member_id: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
  paid_at: string | null;
  billing_reason: string | null;
  total: WhopMoney | null;
  presentment_total: WhopMoney | null;
  retryable: boolean;
  refundable?: boolean;
  refunded_amount?: WhopMoney | null;
  payment_instrument: { display_name: string | null } | null;
};

export type WhopCard = {
  id: string;
  created_at: string;
  card: {
    brand: string | null;
    last4: string | null;
    exp_month: number | null;
    exp_year: number | null;
    expired?: boolean | null;
  } | null;
};

export type WhopSetupIntent = {
  id: string;
  status: string;
  created_at: string;
  member_id: string | null;
  payment_method_id: string | null;
  metadata: Record<string, unknown> | null;
};

export type WhopPaymentStatus = {
  id: string;
  status: string;
  next_action: { type: string; data?: unknown } | null;
  last_payment_error: { message: string | null } | null;
};

export type ManageApi = SyncApi & {
  accountId: string;
  environment: "sandbox" | "production";
  setCancelAtPeriodEnd(membershipId: string, cancel: boolean): Promise<void>;
  listMemberPayments(memberId: string): Promise<WhopReceipt[]>;
  retrieveReceipt(paymentId: string): Promise<WhopReceipt>;
  receiptPdfUrl(paymentId: string): Promise<string>;
  retryPayment(paymentId: string): Promise<void>;
  listCards(memberId: string): Promise<WhopCard[]>;
  createCardSetup(body: {
    account_id: string;
    mode: "setup";
    currency: string;
    metadata: Record<string, string>;
    redirect_url?: string;
  }): Promise<{ id: string }>;
  retrieveSetupIntent(id: string): Promise<WhopSetupIntent>;
  recentSetupIntents(accountId: string): Promise<WhopSetupIntent[]>;
  setMembershipCard(membershipId: string, paymentMethodId: string): Promise<void>;
  chargeSavedCard(body: {
    account_id: string;
    member_id: string;
    payment_method_id: string;
    variant_id: string;
    metadata: Record<string, string>;
    off_session: boolean;
    return_url?: string;
  }): Promise<{ id: string }>;
  paymentStatus(paymentId: string): Promise<WhopPaymentStatus>;
};

export function manageApi() {
  if (!billingAvailable()) throw unprocessable("Payments are not available yet");
  return whopManageApi();
}

async function billingUser(userId: string) {
  return prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { whopMemberId: true, whopPaymentMethodId: true, subscription: true },
  });
}

function openSubscription(subscription: Subscription | null) {
  if (!subscription || !OPEN_STATUSES.includes(subscription.status)) {
    throw notFound("Subscription");
  }
  return subscription;
}

function changeStarted(subscription: Subscription, now = new Date()) {
  return Boolean(subscription.pendingFrom && subscription.pendingFrom <= now);
}

export async function cancelSubscription(userId: string, api: ManageApi = manageApi()) {
  const subscription = openSubscription((await billingUser(userId)).subscription);
  if (subscription.pendingPlanId) {
    if (changeStarted(subscription)) {
      throw unprocessable("Your current plan has already ended", { code: "CHANGE_STARTED" });
    }
    await clearPlanChange(subscription.id);
  }
  if (subscription.cancelAtPeriodEnd) return;
  await api.setCancelAtPeriodEnd(subscription.providerSubscriptionId, true);
  await syncWhopMembership(subscription.providerSubscriptionId, api);
}

async function syncAfterChange(membershipId: string, api: ManageApi, now: Date) {
  try {
    await syncWhopMembership(membershipId, api, now);
  } catch (err) {
    console.error("Whop membership not synced after an admin change:", err);
  }
}

export async function cancelSubscriptionNow(
  userId: string,
  api: ManageApi = manageApi(),
  now = new Date(),
) {
  const subscription = openSubscription((await billingUser(userId)).subscription);
  if (subscription.pendingPlanId) {
    if (changeStarted(subscription, now)) {
      throw unprocessable("A plan change is being paid right now. Try again in a few minutes", {
        code: "CHANGE_STARTED",
      });
    }
    await clearPlanChange(subscription.id);
  }
  await api.cancelMembership(subscription.providerSubscriptionId);
  await syncAfterChange(subscription.providerSubscriptionId, api, now);
  return prisma.subscription.findUniqueOrThrow({ where: { id: subscription.id } });
}

export async function resumeSubscription(userId: string, api: ManageApi = manageApi()) {
  const subscription = openSubscription((await billingUser(userId)).subscription);
  if (!subscription.cancelAtPeriodEnd) return;
  if (subscription.pendingPlanId) {
    if (changeStarted(subscription)) {
      throw unprocessable("Your current plan has already ended", { code: "CHANGE_STARTED" });
    }
    await clearPlanChange(subscription.id);
  }
  await api.setCancelAtPeriodEnd(subscription.providerSubscriptionId, false);
  await syncWhopMembership(subscription.providerSubscriptionId, api);
}

function belongsTo(
  payment: WhopReceipt,
  userId: string,
  user: { whopMemberId: string | null; subscription: Subscription | null },
) {
  if (!user.whopMemberId || payment.member_id !== user.whopMemberId) return false;
  const owner = payment.metadata?.elevate_user_id;
  if (typeof owner === "string" && owner) return owner === userId;
  return payment.membership_id === user.subscription?.providerSubscriptionId;
}

export type BillingPaymentStatus = "PAID" | "REFUNDED" | "FAILED" | "PENDING";

export type BillingPayment = {
  id: string;
  at: Date;
  status: BillingPaymentStatus;
  amount: WhopMoney | null;
  charged: WhopMoney | null;
  card: string | null;
  trialStart: boolean;
  receipt: boolean;
  retryable: boolean;
  refundable: boolean;
  refunded: WhopMoney | null;
  purpose: string | null;
};

const PAYMENT_STATUSES: Record<string, BillingPaymentStatus> = {
  succeeded: "PAID",
  refunded: "REFUNDED",
  auto_refunded: "REFUNDED",
  partially_refunded: "REFUNDED",
  failed: "FAILED",
  blocked: "FAILED",
  past_due: "FAILED",
  canceled: "FAILED",
  uncollectible: "FAILED",
  price_too_low: "FAILED",
};

function paymentStatus(payment: WhopReceipt): BillingPaymentStatus {
  if (payment.substatus && payment.substatus in PAYMENT_STATUSES) {
    return PAYMENT_STATUSES[payment.substatus];
  }
  return payment.status === "paid" ? "PAID" : "PENDING";
}

function isZero(money: WhopMoney | null) {
  return !money || Number(money.amount) === 0;
}

function toBillingPayment(payment: WhopReceipt, subscriptionId?: string): BillingPayment {
  const status = paymentStatus(payment);
  const charged =
    payment.presentment_total &&
    payment.presentment_total.currency !== payment.total?.currency &&
    !isZero(payment.presentment_total)
      ? payment.presentment_total
      : null;
  return {
    id: payment.id,
    at: new Date(payment.paid_at ?? payment.created_at),
    status,
    amount: payment.total,
    charged,
    card: payment.payment_instrument?.display_name ?? null,
    trialStart: status === "PAID" && isZero(payment.total),
    receipt: status === "PAID" || status === "REFUNDED",
    retryable: status === "FAILED" && payment.retryable && payment.membership_id === subscriptionId,
    refundable: Boolean(payment.refundable),
    refunded: isZero(payment.refunded_amount ?? null) ? null : (payment.refunded_amount ?? null),
    purpose:
      typeof payment.metadata?.elevate_purpose === "string"
        ? payment.metadata.elevate_purpose
        : null,
  };
}

export async function listBillingPayments(
  userId: string,
  api: ManageApi = manageApi(),
): Promise<BillingPayment[]> {
  const user = await billingUser(userId);
  if (!user.whopMemberId) return [];
  const payments = await api.listMemberPayments(user.whopMemberId);
  return payments
    .filter((payment) => belongsTo(payment, userId, user))
    .map((payment) => toBillingPayment(payment, user.subscription?.providerSubscriptionId))
    .sort((a, b) => b.at.getTime() - a.at.getTime());
}

export async function receiptUrl(userId: string, paymentId: string, api: ManageApi = manageApi()) {
  const user = await billingUser(userId);
  const payment = await api.retrieveReceipt(paymentId).catch(() => null);
  if (!payment || !belongsTo(payment, userId, user)) throw notFound("Payment");
  if (!toBillingPayment(payment).receipt) {
    throw unprocessable("This payment has no receipt", { code: "NO_RECEIPT" });
  }
  return api.receiptPdfUrl(payment.id);
}

const CENTS = 100;

function cents(money: WhopMoney | null | undefined) {
  return Math.round(Number(money?.amount ?? 0) * CENTS);
}

export type RefundResult = {
  amount: WhopMoney;
  full: boolean;
  purpose: string | null;
};

export async function refundBillingPayment(
  userId: string,
  paymentId: string,
  amount: number | null,
  api: ManageApi = manageApi(),
  now = new Date(),
): Promise<RefundResult> {
  const user = await billingUser(userId);
  const payment = await api.retrieveReceipt(paymentId).catch(() => null);
  if (!payment || !belongsTo(payment, userId, user)) throw notFound("Payment");
  if (!payment.refundable || !payment.total) {
    throw unprocessable("This payment can't be refunded", { code: "NOT_REFUNDABLE" });
  }
  const left = cents(payment.total) - cents(payment.refunded_amount);
  if (left <= 0) throw unprocessable("This payment can't be refunded", { code: "NOT_REFUNDABLE" });

  let partial: number | undefined;
  if (amount !== null) {
    const wanted = Math.round(amount * CENTS);
    if (!Number.isFinite(amount) || wanted <= 0) throw badRequest("Enter the amount to refund");
    if (wanted > left) {
      throw badRequest(
        `At most ${(left / CENTS).toFixed(2)} ${payment.total.currency.toUpperCase()} is left to refund`,
      );
    }
    if (wanted < left) partial = wanted / CENTS;
  }

  await api.refundPayment(payment.id, {
    amount: partial,
    metadata: { elevate_user_id: userId, elevate_purpose: "admin_refund" },
  });
  if (
    payment.membership_id &&
    payment.membership_id === user.subscription?.providerSubscriptionId
  ) {
    await syncAfterChange(payment.membership_id, api, now);
  }
  const refunded = partial === undefined ? left : Math.round(partial * CENTS);
  return {
    amount: { currency: payment.total.currency, amount: (refunded / CENTS).toFixed(2) },
    full: partial === undefined,
    purpose:
      typeof payment.metadata?.elevate_purpose === "string"
        ? payment.metadata.elevate_purpose
        : null,
  };
}

export type BillingCard = {
  brand: string;
  last4: string;
  expMonth: number | null;
  expYear: number | null;
  expired: boolean;
};

export async function currentCard(
  userId: string,
  api: ManageApi = manageApi(),
): Promise<BillingCard | null> {
  const user = await billingUser(userId);
  if (!user.whopMemberId) return null;
  const cards = (await api.listCards(user.whopMemberId)).filter((method) => method.card?.last4);
  const card =
    cards.find((method) => method.id === user.whopPaymentMethodId) ??
    cards.sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  if (!card?.card?.last4) return null;
  return {
    brand: card.card.brand ?? "card",
    last4: card.card.last4,
    expMonth: card.card.exp_month,
    expYear: card.card.exp_year,
    expired: Boolean(card.card.expired),
  };
}

export type CardSetupStart = {
  checkoutId: string;
  environment: "sandbox" | "production";
  returnUrl: string;
};

function cardReturnUrl() {
  return new URL("/billing?card=done", env.BETTER_AUTH_URL).toString();
}

export async function startCardChange(
  userId: string,
  api: ManageApi = manageApi(),
): Promise<CardSetupStart> {
  openSubscription((await billingUser(userId)).subscription);
  const returnUrl = cardReturnUrl();
  const checkout = await api.createCardSetup({
    account_id: api.accountId,
    mode: "setup",
    currency: "usd",
    metadata: { elevate_user_id: userId, elevate_purpose: "card" },
    redirect_url: returnUrl.startsWith("https:") ? returnUrl : undefined,
  });
  return { checkoutId: checkout.id, environment: api.environment, returnUrl };
}

function setupOwnedBy(intent: WhopSetupIntent, userId: string) {
  return intent.metadata?.elevate_user_id === userId;
}

async function latestCardSetup(userId: string, api: ManageApi, now: Date) {
  const intents = await api.recentSetupIntents(api.accountId);
  return (
    intents
      .filter(
        (intent) =>
          setupOwnedBy(intent, userId) &&
          now.getTime() - new Date(intent.created_at).getTime() < RECENT_SETUP_MS,
      )
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null
  );
}

export type CardChangeResult = { status: "saved"; retried: boolean } | { status: "pending" };

export async function finishCardChange(
  userId: string,
  setupIntentId: string | null,
  api: ManageApi = manageApi(),
  now = new Date(),
): Promise<CardChangeResult> {
  const subscription = openSubscription((await billingUser(userId)).subscription);

  const intent = setupIntentId
    ? await api.retrieveSetupIntent(setupIntentId).catch(() => null)
    : await latestCardSetup(userId, api, now);
  if (!intent || !setupOwnedBy(intent, userId)) throw notFound("Card setup");
  if (intent.status === "processing" || intent.status === "requires_action") {
    return { status: "pending" };
  }
  if (intent.status !== "succeeded" || !intent.payment_method_id) {
    throw unprocessable("The card was not saved", { code: "CARD_NOT_SAVED" });
  }

  const paymentMethodId = intent.payment_method_id;
  const changeDue = Boolean(subscription.pendingPlanId) && changeStarted(subscription, now);
  if (!changeDue) await api.setMembershipCard(subscription.providerSubscriptionId, paymentMethodId);
  await prisma.user.update({
    where: { id: userId },
    data: { whopPaymentMethodId: paymentMethodId },
  });

  if (changeDue) {
    const outcome = await chargeDueChange(subscription, api, now, { force: true });
    return { status: "saved", retried: outcome !== "not due" };
  }

  let retried = false;
  if (subscription.status === "PAST_DUE") {
    const receipt = await failedPayment(subscription, api);
    if (receipt?.retryable) {
      await api.retryPayment(receipt.id).catch((err: unknown) => {
        if (!whopDeclineMessage(err)) throw err;
      });
      retried = true;
    }
  }
  await syncWhopMembership(subscription.providerSubscriptionId, api, now);
  return { status: "saved", retried };
}

async function failedPayment(subscription: Subscription, api: ManageApi) {
  const failed = (await api.listMembershipPayments(subscription.providerSubscriptionId)).find(
    (payment) => payment.status !== "paid",
  );
  return failed ? api.retrieveReceipt(failed.id) : null;
}

export type FailedPaymentResult =
  { status: "paid" } | { status: "pending" } | { status: "failed"; message: string };

const NOT_RETRYABLE = () =>
  unprocessable("This payment can't be tried again. Change your card to pay it.", {
    code: "PAYMENT_NOT_RETRYABLE",
  });

export async function payFailedPayment(
  userId: string,
  api: ManageApi = manageApi(),
  now = new Date(),
): Promise<FailedPaymentResult> {
  const subscription = openSubscription((await billingUser(userId)).subscription);
  if (subscription.status !== "PAST_DUE" || subscription.pendingPlanId) {
    throw notFound("Failed payment");
  }
  const receipt = await failedPayment(subscription, api);
  if (!receipt) throw notFound("Failed payment");
  if (!receipt.retryable) throw NOT_RETRYABLE();

  try {
    await api.retryPayment(receipt.id);
  } catch (err) {
    if (isWhopConflict(err)) throw NOT_RETRYABLE();
    const declined = whopDeclineMessage(err);
    if (!declined) throw err;
    await syncWhopMembership(subscription.providerSubscriptionId, api, now);
    return { status: "failed", message: declined };
  }
  const outcome = chargeOutcome(await api.paymentStatus(receipt.id), false);
  await syncWhopMembership(subscription.providerSubscriptionId, api, now);
  return outcome.status === "action" ? { status: "pending" } : outcome;
}
