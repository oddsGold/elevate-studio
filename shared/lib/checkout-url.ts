import type { PlanId } from "@/shared/constants/plans";

export function checkoutUrl(planId: PlanId, interval: "MONTH" | "YEAR") {
  return `/checkout?${new URLSearchParams({ plan: planId, interval })}`;
}
