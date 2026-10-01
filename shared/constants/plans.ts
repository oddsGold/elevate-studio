export const PLAN_IDS = ["PLUS", "PRO", "MAX"] as const;

export type PlanId = (typeof PLAN_IDS)[number];

export type Plan = {
  id: PlanId;
  name: string;
  monthlyPriceMicroUsd: number;
  storageBytes: number;
  storageCostMicroUsd: number;
};

const USD = 1_000_000;
const GB = 1_000_000_000;

export const PLANS: Record<PlanId, Plan> = {
  PLUS: {
    id: "PLUS",
    name: "Plus",
    monthlyPriceMicroUsd: 62.5 * USD,
    storageBytes: 200 * GB,
    storageCostMicroUsd: 3 * USD,
  },
  PRO: {
    id: "PRO",
    name: "Pro",
    monthlyPriceMicroUsd: 125 * USD,
    storageBytes: 400 * GB,
    storageCostMicroUsd: 6 * USD,
  },
  MAX: {
    id: "MAX",
    name: "Max",
    monthlyPriceMicroUsd: 250 * USD,
    storageBytes: 1000 * GB,
    storageCostMicroUsd: 15 * USD,
  },
};

export const BILLING = {
  paymentFeeShare: 0.05,
  costShare: 0.3,
  weeksPerMonth: 4.35,
  monthsPerYearPrice: 10,
  usageResetWeeksPerMonth: 4,
  usageResetMarkup: 1.6,
  containerReserveShare: 0.01,
  trialDays: 7,
} as const;

export function yearlyPriceMicroUsd(plan: Plan) {
  return plan.monthlyPriceMicroUsd * BILLING.monthsPerYearPrice;
}

export function weeklyBudgetMicroUsd(plan: Plan) {
  const net = plan.monthlyPriceMicroUsd * (1 - BILLING.paymentFeeShare) - plan.storageCostMicroUsd;
  return Math.floor((net / BILLING.weeksPerMonth) * BILLING.costShare);
}

export function containerReserveMicroUsd(plan: Plan) {
  return Math.floor(weeklyBudgetMicroUsd(plan) * BILLING.containerReserveShare);
}

export function usageResetPriceMicroUsd(plan: Plan) {
  return Math.round(
    (plan.monthlyPriceMicroUsd / BILLING.usageResetWeeksPerMonth) * BILLING.usageResetMarkup,
  );
}
