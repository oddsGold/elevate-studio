"use server";

import { badRequest, notFound } from "@/server/http/errors";
import {
  cancelSubscription,
  cancelSubscriptionNow,
  payFailedPayment,
  refundBillingPayment,
  resumeSubscription,
} from "@/server/modules/billing/manage";
import { USAGE_RESET } from "@/server/modules/billing/catalog";
import { PLAN_CHANGE } from "@/server/modules/billing/sync";
import type { Db } from "@/server/db";
import { formatMoney } from "@admin/components/users/format";
import { runAdminAction } from "@admin/server/actions";

async function userOf(db: Db, userId: string) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true },
  });
  if (!user) throw notFound("User");
  return { type: "user" as const, id: user.id, label: user.email };
}

const WHOP_TIMEOUT_MS = 30_000;

const PURPOSES: Record<string, string> = {
  [USAGE_RESET]: "Usage reset",
  [PLAN_CHANGE]: "Plan change",
};

export async function cancelAtPeriodEndAction(userId: string, reason: string) {
  return runAdminAction(
    {
      access: "billing.cancelAtPeriodEnd",
      action: "billing.cancelAtPeriodEnd",
      reason,
      timeoutMs: WHOP_TIMEOUT_MS,
    },
    async ({ db }) => {
      const target = await userOf(db, userId);
      await cancelSubscription(userId);
      return { data: null, target };
    },
  );
}

export async function resumeAction(userId: string, reason: string) {
  return runAdminAction(
    {
      access: "billing.cancelAtPeriodEnd",
      action: "billing.resume",
      reason,
      timeoutMs: WHOP_TIMEOUT_MS,
    },
    async ({ db }) => {
      const target = await userOf(db, userId);
      await resumeSubscription(userId);
      return { data: null, target };
    },
  );
}

export async function cancelNowAction(userId: string, reason: string) {
  return runAdminAction(
    {
      access: "billing.cancelNow",
      action: "billing.cancelNow",
      reason,
      timeoutMs: WHOP_TIMEOUT_MS,
    },
    async ({ db }) => {
      const target = await userOf(db, userId);
      const subscription = await cancelSubscriptionNow(userId);
      return {
        data: { status: subscription.status, filesDeleteAt: subscription.filesDeleteAt },
        target,
        details: { membership: subscription.providerSubscriptionId },
      };
    },
  );
}

export async function refundAction(
  userId: string,
  { paymentId, amount }: { paymentId: string; amount: number | null },
  reason: string,
) {
  return runAdminAction(
    { access: "billing.refund", action: "billing.refund", reason, timeoutMs: WHOP_TIMEOUT_MS },
    async ({ db }) => {
      if (!paymentId) throw badRequest("Choose a payment");
      const target = await userOf(db, userId);
      const result = await refundBillingPayment(userId, paymentId, amount);
      return {
        data: { amount: result.amount, full: result.full },
        target,
        details: {
          payment: paymentId,
          refunded: `${formatMoney(result.amount)}${result.full ? " (all that was left)" : ""}`,
          ...(result.purpose && PURPOSES[result.purpose] && { for: PURPOSES[result.purpose] }),
        },
      };
    },
  );
}

export async function retryPaymentAction(userId: string, reason: string) {
  return runAdminAction(
    { access: "billing.retry", action: "billing.retry", reason, timeoutMs: WHOP_TIMEOUT_MS },
    async ({ db }) => {
      const target = await userOf(db, userId);
      const result = await payFailedPayment(userId);
      return {
        data: result,
        target,
        details: {
          result:
            result.status === "paid"
              ? "Paid"
              : result.status === "pending"
                ? "Waits for the bank"
                : `Declined: ${result.message}`,
        },
      };
    },
  );
}
