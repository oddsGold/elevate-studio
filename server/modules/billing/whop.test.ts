import { WhopError } from "@whop/sdk";
import { describe, expect, it } from "vitest";
import {
  isAlreadyTerminated,
  planOfWhopVariant,
  subscriptionStatusFromWhop,
  whopVariantId,
  whopVariants,
} from "./whop";

const SOURCE = {
  WHOP_PLAN_PLUS_MONTH: "plan_plus_m",
  WHOP_PLAN_PLUS_YEAR: "plan_plus_y",
  WHOP_PLAN_PRO_MONTH: "plan_pro_m",
  WHOP_PLAN_PRO_YEAR: "plan_pro_y",
  WHOP_PLAN_MAX_MONTH: "plan_max_m",
  WHOP_PLAN_PRO_YEAR_NO_TRIAL: "plan_pro_y_paid",
  BILLING_ENABLED: false,
};

describe("whop variants", () => {
  const variants = whopVariants(SOURCE);

  it("reads the plan ids with and without a trial from the environment", () => {
    expect(whopVariantId({ planId: "PRO", interval: "YEAR", trial: true }, variants)).toBe(
      "plan_pro_y",
    );
    expect(whopVariantId({ planId: "PRO", interval: "YEAR", trial: false }, variants)).toBe(
      "plan_pro_y_paid",
    );
  });

  it("fails clearly when a plan id is missing", () => {
    expect(() => whopVariantId({ planId: "MAX", interval: "YEAR", trial: true }, variants)).toThrow(
      "WHOP_PLAN_MAX_YEAR is not set",
    );
    expect(() =>
      whopVariantId({ planId: "PLUS", interval: "MONTH", trial: false }, variants),
    ).toThrow("WHOP_PLAN_PLUS_MONTH_NO_TRIAL is not set");
  });

  it("finds our plan, interval and trial from a Whop plan id", () => {
    expect(planOfWhopVariant("plan_max_m", variants)).toEqual({
      planId: "MAX",
      interval: "MONTH",
      trial: true,
    });
    expect(planOfWhopVariant("plan_pro_y_paid", variants)).toEqual({
      planId: "PRO",
      interval: "YEAR",
      trial: false,
    });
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

describe("isAlreadyTerminated", () => {
  const whopError = (statusCode: number, message: string) =>
    new WhopError({ statusCode, body: { error: { type: "bad_request", message } } });

  it("treats cancelling a membership Whop already ended as done", () => {
    expect(
      isAlreadyTerminated(whopError(400, "This membership has already been terminated.")),
    ).toBe(true);
  });

  it("keeps every other error", () => {
    expect(isAlreadyTerminated(whopError(400, "Invalid membership"))).toBe(false);
    expect(
      isAlreadyTerminated(whopError(404, "This membership has already been terminated.")),
    ).toBe(false);
    expect(isAlreadyTerminated(new Error("This membership has already been terminated."))).toBe(
      false,
    );
  });
});
