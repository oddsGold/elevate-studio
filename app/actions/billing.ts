"use server";

import {
  cancelSubscription,
  finishCardChange,
  receiptUrl,
  resumeSubscription,
} from "@/server/modules/billing/manage";
import { runAction } from "./run";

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
