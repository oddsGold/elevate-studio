"use server";

import { z } from "zod";
import { manageBillingUrl, startCheckout } from "@/server/modules/billing/account";
import { BILLING_INTERVALS } from "@/server/modules/billing/catalog";
import { PLAN_IDS } from "@/shared/constants/plans";
import { runAction } from "./run";

export async function startCheckoutAction(planId: string, interval: string) {
  return runAction((userId) =>
    startCheckout(userId, {
      planId: z.enum(PLAN_IDS).parse(planId),
      interval: z.enum(BILLING_INTERVALS).parse(interval),
    }),
  );
}

export async function manageBillingAction() {
  return runAction((userId) => manageBillingUrl(userId));
}
