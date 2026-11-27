import "server-only";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import { notFound, unprocessable } from "@/server/http/errors";
import { applyUsageReset } from "@/server/modules/usage/ledger";
import { billingOwnerOf, currentUsagePeriod } from "@/server/modules/usage/period";
import {
  BILLING,
  PLAN_IDS,
  PLANS,
  usageResetPriceMicroUsd,
  type PlanId,
} from "@/shared/constants/plans";
import { billingAvailable } from "./account";
import { USAGE_RESET } from "./catalog";
import type { ManageApi } from "./manage";
import { chargeOutcome, savedCard } from "./saved-card";
import type { SyncApi, WhopPayment } from "./sync";
import { whopManageApi, whopResetVariantId } from "./whop";

const RECENT_RESET_MS = 60 * 60 * 1000;
const RESET_VALID_MS = BILLING.usageResetValidDays * 24 * 60 * 60 * 1000;

export type UsageResetApi = Pick<
  ManageApi,
  | "accountId"
  | "listCards"
  | "chargeSavedCard"
  | "paymentStatus"
  | "retrievePayment"
  | "cancelMembership"
>;

export type UsageResetOffer = { planId: PlanId; priceMicroUsd: number };

export type StoredUsageReset = {
  id: string;
  planId: PlanId;
  expiresAt: Date;
  usable: boolean;
};

export type UsageResets = {
  offer: UsageResetOffer | null;
  full: boolean;
  stored: StoredUsageReset[];
};

export type UsageResetResult =
  | { status: "bought"; resetId: string }
  | { status: "pending" }
  | { status: "action"; url: string }
  | { status: "failed"; message: string };

function usageResetApi() {
  if (!billingAvailable()) throw unprocessable("Payments are not available yet");
  return whopManageApi();
}

function isPlanId(value: unknown): value is PlanId {
  return typeof value === "string" && (PLAN_IDS as readonly string[]).includes(value);
}

function resetReturnUrl() {
  return new URL("/usage?reset=done", env.BETTER_AUTH_URL).toString();
}

function unavailable() {
  return unprocessable("A usage reset is not available for your plan right now", {
    code: "USAGE_RESET_UNAVAILABLE",
  });
}

async function resetPlanOf(userId: string, now: Date) {
  if (!billingAvailable()) return null;
  const owner = await billingOwnerOf(userId, now);
  const subscription = owner.subscription;
  if (owner.grant || !subscription || !isPlanId(subscription.planId)) return null;
  if (subscription.status !== "TRIALING" && subscription.status !== "ACTIVE") return null;
  return {
    planId: subscription.planId,
    priceMicroUsd: usageResetPriceMicroUsd(PLANS[subscription.planId]),
  };
}

export async function usageResets(userId: string, now = new Date()): Promise<UsageResets | null> {
  const plan = await resetPlanOf(userId, now);
  if (!plan) return null;
  const [unused, charging] = await Promise.all([
    prisma.usageReset.findMany({
      where: { userId, status: "PAID", expiresAt: { gt: now } },
      orderBy: { expiresAt: "asc" },
    }),
    prisma.usageReset.count({
      where: {
        userId,
        status: "PENDING",
        createdAt: { gt: new Date(now.getTime() - RECENT_RESET_MS) },
      },
    }),
  ]);
  return {
    offer: whopResetVariantId(plan.planId) ? plan : null,
    full: unused.length + charging >= BILLING.usageResetMaxUnused,
    stored: unused.map((reset) => ({
      id: reset.id,
      planId: isPlanId(reset.planId) ? reset.planId : plan.planId,
      expiresAt: reset.expiresAt!,
      usable: Number(reset.priceMicroUsd) >= plan.priceMicroUsd,
    })),
  };
}

async function recordReset(paymentId: string, data: { userId: string; planId: PlanId }) {
  return prisma.usageReset.upsert({
    where: { providerPaymentId: paymentId },
    create: {
      userId: data.userId,
      planId: data.planId,
      priceMicroUsd: BigInt(usageResetPriceMicroUsd(PLANS[data.planId])),
      provider: "WHOP",
      providerPaymentId: paymentId,
    },
    update: {},
  });
}

async function markResetPaid(resetId: string, now: Date) {
  const { count } = await prisma.usageReset.updateMany({
    where: { id: resetId, status: { in: ["PENDING", "FAILED"] } },
    data: { status: "PAID", paidAt: now, expiresAt: new Date(now.getTime() + RESET_VALID_MS) },
  });
  return count > 0;
}

export async function applyResetPayment(
  payment: WhopPayment,
  api: Pick<SyncApi, "cancelMembership">,
  now = new Date(),
) {
  const userId = payment.metadata?.elevate_user_id;
  const planId = payment.metadata?.elevate_plan;
  if (typeof userId !== "string" || !isPlanId(planId)) {
    return { outcome: "ignored", reason: "usage reset without an account" } as const;
  }
  if (!(await prisma.user.findUnique({ where: { id: userId }, select: { id: true } }))) {
    return { outcome: "ignored", reason: "unknown user" } as const;
  }
  if (payment.status !== "paid") {
    return { outcome: "ignored", reason: "usage reset not paid" } as const;
  }

  const reset = await recordReset(payment.id, { userId, planId });
  const bought = await markResetPaid(reset.id, now);
  if (payment.membership_id) await api.cancelMembership(payment.membership_id);
  return { outcome: "usage reset", userId, resetId: reset.id, bought } as const;
}

async function settleReset(
  paymentId: string,
  buyerPresent: boolean,
  api: UsageResetApi,
  now: Date,
): Promise<UsageResetResult> {
  const outcome = chargeOutcome(await api.paymentStatus(paymentId), buyerPresent);
  if (outcome.status === "paid") {
    const result = await applyResetPayment(await api.retrievePayment(paymentId), api, now);
    if (result.outcome === "usage reset") return { status: "bought", resetId: result.resetId };
    return { status: "pending" };
  }
  if (outcome.status === "failed") {
    await prisma.usageReset.updateMany({
      where: { providerPaymentId: paymentId, status: "PENDING" },
      data: { status: "FAILED" },
    });
  }
  return outcome;
}

export async function buyUsageReset(
  userId: string,
  api: UsageResetApi = usageResetApi(),
  now = new Date(),
): Promise<UsageResetResult> {
  const resets = await usageResets(userId, now);
  const offer = resets?.offer;
  if (!offer) throw unavailable();
  if (resets.full) {
    throw unprocessable(
      `You already have ${BILLING.usageResetMaxUnused} unused resets. Use one before buying another.`,
      { code: "USAGE_RESET_LIMIT" },
    );
  }
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { whopMemberId: true, whopPaymentMethodId: true },
  });
  const card = await savedCard(user, api);
  const returnUrl = resetReturnUrl();
  const onSession = returnUrl.startsWith("https:");

  const payment = await api.chargeSavedCard({
    account_id: api.accountId,
    member_id: card.memberId,
    payment_method_id: card.paymentMethodId,
    variant_id: whopResetVariantId(offer.planId)!,
    metadata: {
      elevate_user_id: userId,
      elevate_purpose: USAGE_RESET,
      elevate_plan: offer.planId,
    },
    off_session: !onSession,
    return_url: onSession ? returnUrl : undefined,
  });
  await recordReset(payment.id, { userId, planId: offer.planId });
  return settleReset(payment.id, true, api, now);
}

export async function finishUsageReset(
  userId: string,
  api: UsageResetApi = usageResetApi(),
  now = new Date(),
): Promise<UsageResetResult> {
  const reset = await prisma.usageReset.findFirst({
    where: { userId, createdAt: { gt: new Date(now.getTime() - RECENT_RESET_MS) } },
    orderBy: { createdAt: "desc" },
  });
  if (!reset) throw notFound("Usage reset");
  if (reset.status === "FAILED") {
    return { status: "failed", message: "The payment didn't go through" };
  }
  if (reset.status !== "PENDING") return { status: "bought", resetId: reset.id };
  return settleReset(reset.providerPaymentId, true, api, now);
}

export async function activateUsageReset(userId: string, resetId: string, now = new Date()) {
  const reset = await prisma.usageReset.findFirst({ where: { id: resetId, userId } });
  if (!reset) throw notFound("Usage reset");
  if (reset.status === "APPLIED") return { status: "applied" } as const;
  if (reset.status !== "PAID" || !reset.expiresAt || reset.expiresAt <= now) {
    throw unprocessable("This reset has expired", { code: "USAGE_RESET_EXPIRED" });
  }
  const plan = await resetPlanOf(userId, now);
  if (!plan) throw unavailable();
  if (Number(reset.priceMicroUsd) < plan.priceMicroUsd) {
    throw unprocessable("This reset was bought for a cheaper plan", {
      code: "USAGE_RESET_OTHER_PLAN",
    });
  }
  const period = await currentUsagePeriod(await billingOwnerOf(userId, now), now);
  if (!period) throw unavailable();
  await applyUsageReset(reset.id, period.id, now);
  return { status: "applied" } as const;
}

export async function expireUsageResets(now = new Date()) {
  const [lapsed, ended] = await Promise.all([
    prisma.usageReset.updateMany({
      where: { status: "PAID", expiresAt: { lte: now } },
      data: { status: "EXPIRED" },
    }),
    prisma.usageReset.updateMany({
      where: {
        status: "PAID",
        user: {
          OR: [
            { subscription: null },
            { subscription: { status: { in: ["CANCELED", "EXPIRED"] } } },
          ],
        },
      },
      data: { status: "EXPIRED" },
    }),
  ]);
  return { expired: lapsed.count + ended.count };
}
