"use server";

import { manageBillingUrl } from "@/server/modules/billing/account";
import { runAction } from "./run";

export async function manageBillingAction() {
  return runAction((userId) => manageBillingUrl(userId));
}
