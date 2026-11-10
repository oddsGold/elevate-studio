import { describe, expect, it } from "vitest";
import {
  containerReserveMicroUsd,
  PLANS,
  processingCostMicroUsd,
  usageChargeMicroUsd,
  usageResetPriceMicroUsd,
  weeklyBudgetMicroUsd,
  yearlyPriceMicroUsd,
} from "./plans";

const usd = (microUsd: number) => microUsd / 1_000_000;

describe("plans", () => {
  it.each([
    ["PLUS", 12.96],
    ["PRO", 25.92],
    ["MAX", 51.15],
  ] as const)("gives %s a weekly budget of about $%s", (id, expected) => {
    expect(usd(weeklyBudgetMicroUsd(PLANS[id]))).toBeCloseTo(expected, 2);
  });

  it.each([
    ["PLUS", 3.89],
    ["PRO", 7.78],
    ["MAX", 15.34],
  ] as const)("lets %s spend about $%s of AI cost a week", (id, cost) => {
    const charge = usageChargeMicroUsd("CHAT", cost * 1_000_000);
    expect(charge / weeklyBudgetMicroUsd(PLANS[id])).toBeCloseTo(1, 2);
  });

  it("charges AI at cost / 0.3 and processing at cost / 0.8", () => {
    expect(usageChargeMicroUsd("CHAT", 3_000_000)).toBe(10_000_000);
    expect(usageChargeMicroUsd("TRANSCRIBE", 900)).toBe(3_000);
    expect(usageChargeMicroUsd("PROXY", 220_000)).toBe(275_000);
    expect(usageChargeMicroUsd("PREVIEW", 0)).toBe(0);
  });

  it("rounds a charge up to a whole micro-dollar", () => {
    expect(usageChargeMicroUsd("CHAT", 1)).toBe(4);
    expect(usageChargeMicroUsd("PREVIEW", 1)).toBe(2);
  });

  it("puts an hour of 1080p proxies at about 2% of a Plus week", () => {
    const share = usageChargeMicroUsd("PROXY", 220_000) / weeklyBudgetMicroUsd(PLANS.PLUS);
    expect(share).toBeCloseTo(0.021, 3);
  });

  it("puts 38.5 minutes of Runpod 8v at about $0.22, the measured hour of 1080p proxies", () => {
    expect(usd(processingCostMicroUsd("RUNPOD_CPU5C_8", 38.5 * 60))).toBeCloseTo(0.22, 2);
  });

  it("rounds a machine cost up to a whole micro-dollar and never below zero", () => {
    expect(processingCostMicroUsd("CLOUDFLARE_STANDARD_2", 10)).toBe(360);
    expect(processingCostMicroUsd("CLOUDFLARE_STANDARD_2", 0.01)).toBe(1);
    expect(processingCostMicroUsd("RUNPOD_CPU5C_8", -5)).toBe(0);
  });

  it.each([
    ["PLUS", 25],
    ["PRO", 50],
    ["MAX", 100],
  ] as const)("prices the %s usage reset at $%s", (id, expected) => {
    expect(usd(usageResetPriceMicroUsd(PLANS[id]))).toBe(expected);
  });

  it.each([
    ["PLUS", 625],
    ["PRO", 1250],
    ["MAX", 2500],
  ] as const)("prices a %s year at $%s", (id, expected) => {
    expect(usd(yearlyPriceMicroUsd(PLANS[id]))).toBe(expected);
  });

  it("reserves 1% of the weekly budget for containers", () => {
    const plan = PLANS.PRO;
    expect(containerReserveMicroUsd(plan)).toBe(Math.floor(weeklyBudgetMicroUsd(plan) / 100));
  });

  it("keeps money in whole micro-dollars", () => {
    for (const plan of Object.values(PLANS)) {
      expect(Number.isInteger(weeklyBudgetMicroUsd(plan))).toBe(true);
      expect(Number.isInteger(usageResetPriceMicroUsd(plan))).toBe(true);
    }
  });
});
