"use server";

import { badRequest } from "@/server/http/errors";
import {
  cancelSubscription,
  finishCardChange,
  payFailedPayment,
  receiptUrl,
  resumeSubscription,
} from "@/server/modules/billing/manage";
import {
  cancelPlanChange,
  changePlanNow,
  finishPlanChange,
  payDueChange,
  schedulePlanChange,
  type PlanOffer,
} from "@/server/modules/billing/plan-change";
import {
  activateUsageReset,
  buyUsageReset,
  finishUsageReset,
} from "@/server/modules/billing/usage-reset";
import { PLAN_IDS } from "@/shared/constants/plans";
import { runAction } from "./run";

function offerOf(planId: string, interval: string): PlanOffer {
  if (!(PLAN_IDS as readonly string[]).includes(planId)) throw badRequest("Unknown plan");
  if (interval !== "MONTH" && interval !== "YEAR") throw badRequest("Unknown billing period");
  return { planId: planId as PlanOffer["planId"], interval };
}

export async function cancelSubscriptionAction() {
  return runAction((userId) => cancelSubscription(userId));
}

export async function resumeSubscriptionAction() {
  return runAction((userId) => resumeSubscription(userId));
}

export async function receiptUrlAction(paymentId: string) {
  return runAction((userId) => receiptUrl(userId, paymentId));
}

export async function finishCardChangeAction(setupIntentId: string | null) {
  return runAction((userId) => finishCardChange(userId, setupIntentId));
}

export async function payFailedPaymentAction() {
  return runAction((userId) => payFailedPayment(userId));
}

export async function changePlanNowAction(planId: string, interval: string) {
  return runAction((userId) => changePlanNow(userId, offerOf(planId, interval)));
}

export async function schedulePlanChangeAction(planId: string, interval: string) {
  return runAction((userId) => schedulePlanChange(userId, offerOf(planId, interval)));
}

export async function cancelPlanChangeAction() {
  return runAction((userId) => cancelPlanChange(userId));
}

export async function payDueChangeAction() {
  return runAction((userId) => payDueChange(userId));
}

export async function finishPlanChangeAction() {
  return runAction((userId) => finishPlanChange(userId));
}

export async function buyUsageResetAction() {
  return runAction((userId) => buyUsageReset(userId));
}

export async function finishUsageResetAction() {
  return runAction((userId) => finishUsageReset(userId));
}

export async function activateUsageResetAction(resetId: string) {
  return runAction((userId) => activateUsageReset(userId, resetId));
}
