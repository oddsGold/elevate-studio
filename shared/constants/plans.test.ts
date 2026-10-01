import { describe, expect, it } from "vitest";
import {
  containerReserveMicroUsd,
  PLANS,
  usageResetPriceMicroUsd,
  weeklyBudgetMicroUsd,
  yearlyPriceMicroUsd,
} from "./plans";

const usd = (microUsd: number) => microUsd / 1_000_000;

describe("plans", () => {
  it.each([
    ["PLUS", 3.89],
    ["PRO", 7.78],
    ["MAX", 15.34],
  ] as const)("gives %s a weekly budget of about $%s", (id, expected) => {
    expect(usd(weeklyBudgetMicroUsd(PLANS[id]))).toBeCloseTo(expected, 1);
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
