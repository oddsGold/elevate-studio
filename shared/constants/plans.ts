export const PLAN_IDS = ["PLUS", "PRO", "MAX"] as const;

export type PlanId = (typeof PLAN_IDS)[number];

export const USAGE_KINDS = [
  "CHAT",
  "PIPELINE",
  "TRANSCRIBE",
  "AUTOMASK",
  "PROXY",
  "PREVIEW",
] as const;

export type UsageKind = (typeof USAGE_KINDS)[number];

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
  paymentFeeShare: 0.07,
  usageCostShares: {
    CHAT: 0.3,
    PIPELINE: 0.3,
    TRANSCRIBE: 0.3,
    AUTOMASK: 0.3,
    PROXY: 0.8,
    PREVIEW: 0.8,
  } satisfies Record<UsageKind, number>,
  containerReserveKinds: ["PREVIEW"] satisfies UsageKind[],
  weeksPerMonth: 4.35,
  monthsPerYearPrice: 10,
  usageResetWeeksPerMonth: 4,
  usageResetMarkup: 1.6,
  usageResetValidDays: 14,
  usageResetMaxUnused: 3,
  containerReserveShare: 0.01,
  trialDays: 7,
  paymentRetryDays: 5,
  filesKeptDays: 7,
} as const;

export const PROCESSING_MACHINES = {
  RUNPOD_CPU5C_8: { name: "runpod-cpu5c-8-16", microUsdPerSecond: 95 },
  CLOUDFLARE_STANDARD_2: { name: "cloudflare-standard-2", microUsdPerSecond: 36 },
} as const;

export type ProcessingMachine = keyof typeof PROCESSING_MACHINES;

export function processingCostMicroUsd(machine: ProcessingMachine, seconds: number) {
  return Math.ceil(Math.max(0, seconds) * PROCESSING_MACHINES[machine].microUsdPerSecond);
}

export function yearlyPriceMicroUsd(plan: Plan) {
  return plan.monthlyPriceMicroUsd * BILLING.monthsPerYearPrice;
}

export function weeklyBudgetMicroUsd(plan: Plan) {
  const net = plan.monthlyPriceMicroUsd * (1 - BILLING.paymentFeeShare) - plan.storageCostMicroUsd;
  return Math.floor(net / BILLING.weeksPerMonth);
}

export function usageChargeMicroUsd(kind: UsageKind, costMicroUsd: number) {
  return Math.ceil(costMicroUsd / BILLING.usageCostShares[kind]);
}

export function containerReserveMicroUsd(plan: Plan) {
  return Math.floor(weeklyBudgetMicroUsd(plan) * BILLING.containerReserveShare);
}

export function usageResetPriceMicroUsd(plan: Plan) {
  return Math.round(
    (plan.monthlyPriceMicroUsd / BILLING.usageResetWeeksPerMonth) * BILLING.usageResetMarkup,
  );
}
