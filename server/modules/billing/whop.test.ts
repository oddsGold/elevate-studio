import { describe, expect, it } from "vitest";
import { planOfWhopVariant, subscriptionStatusFromWhop, whopVariantId, whopVariants } from "./whop";

const SOURCE = {
  WHOP_PLAN_PLUS_MONTH: "plan_plus_m",
  WHOP_PLAN_PLUS_YEAR: "plan_plus_y",
  WHOP_PLAN_PRO_MONTH: "plan_pro_m",
  WHOP_PLAN_PRO_YEAR: "plan_pro_y",
  WHOP_PLAN_MAX_MONTH: "plan_max_m",
  BILLING_ENABLED: false,
};

describe("whop variants", () => {
  const variants = whopVariants(SOURCE);

  it("reads the plan ids from the environment", () => {
    expect(whopVariantId("PRO", "YEAR", variants)).toBe("plan_pro_y");
  });

  it("fails clearly when a plan id is missing", () => {
    expect(() => whopVariantId("MAX", "YEAR", variants)).toThrow("WHOP_PLAN_MAX_YEAR is not set");
  });

  it("finds our plan and interval from a Whop plan id", () => {
    expect(planOfWhopVariant("plan_max_m", variants)).toEqual({ planId: "MAX", interval: "MONTH" });
    expect(planOfWhopVariant("plan_unknown", variants)).toBeNull();
  });
});

describe("subscriptionStatusFromWhop", () => {
  it.each([
    ["trialing", "TRIALING"],
    ["active", "ACTIVE"],
    ["past_due", "PAST_DUE"],
    ["unresolved", "PAST_DUE"],
    ["canceled", "CANCELED"],
    ["expired", "EXPIRED"],
    ["completed", "EXPIRED"],
  ])("maps %s to %s", (status, expected) => {
    expect(subscriptionStatusFromWhop(status)).toBe(expected);
  });

  it("refuses a status it does not know", () => {
    expect(() => subscriptionStatusFromWhop("paused")).toThrow("Unknown Whop membership status");
  });
});
