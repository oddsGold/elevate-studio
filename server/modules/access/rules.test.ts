import { describe, expect, it } from "vitest";
import { ApiError } from "@/server/http/errors";
import { PLANS } from "@/shared/constants/plans";
import {
  assertCanCreate,
  assertStorageAvailable,
  resolveAccess,
  type AccessInput,
  type SubscriptionStatus,
} from "./rules";

const GB = 1_000_000_000n;

function input(overrides: Partial<AccessInput> = {}): AccessInput {
  return {
    billingEnabled: true,
    subscription: { status: "ACTIVE", planId: "PLUS" },
    usage: null,
    storageUsedBytes: 0n,
    ...overrides,
  };
}

function errorOf(fn: () => void) {
  try {
    fn();
  } catch (err) {
    if (err instanceof ApiError) return { status: err.status, code: err.details?.code };
    throw err;
  }
  return null;
}

describe("resolveAccess", () => {
  it("treats everyone as an active Max subscriber while billing is off", () => {
    const access = resolveAccess(
      input({
        billingEnabled: false,
        subscription: null,
        usage: { usedMicroUsd: 10n, budgetMicroUsd: 1n },
      }),
    );
    expect(access.plan?.id).toBe("MAX");
    expect(access.status).toBe("ACTIVE");
    expect(access.canCreate).toBe(true);
    expect(access.usageShare).toBe(0);
    expect(access.storage.quotaBytes).toBe(BigInt(PLANS.MAX.storageBytes));
  });

  it("gives no access without a subscription once billing is on", () => {
    const access = resolveAccess(input({ subscription: null }));
    expect(access.status).toBe("NONE");
    expect(access.plan).toBeNull();
    expect(access.canOpenEditor).toBe(false);
    expect(access.canCreate).toBe(false);
    expect(access.storage.quotaBytes).toBe(0n);
  });

  it("ignores an unknown plan", () => {
    const access = resolveAccess(input({ subscription: { status: "ACTIVE", planId: "GOLD" } }));
    expect(access.status).toBe("NONE");
  });

  it.each<[SubscriptionStatus, boolean, boolean]>([
    ["TRIALING", true, true],
    ["ACTIVE", true, true],
    ["PAST_DUE", true, false],
    ["CANCELED", false, false],
    ["INCOMPLETE", false, false],
    ["INCOMPLETE_EXPIRED", false, false],
  ])("%s: editor %s, create %s", (status, canOpenEditor, canCreate) => {
    const access = resolveAccess(input({ subscription: { status, planId: "PRO" } }));
    expect(access.canOpenEditor).toBe(canOpenEditor);
    expect(access.canCreate).toBe(canCreate);
  });

  it("blocks creating at 100% of the weekly budget but keeps the editor open", () => {
    const below = resolveAccess(input({ usage: { usedMicroUsd: 99n, budgetMicroUsd: 100n } }));
    const full = resolveAccess(input({ usage: { usedMicroUsd: 100n, budgetMicroUsd: 100n } }));
    expect(below.canCreate).toBe(true);
    expect(full.canCreate).toBe(false);
    expect(full.canOpenEditor).toBe(true);
    expect(full.usageShare).toBe(1);
  });
});

describe("assertCanCreate", () => {
  it.each<[Partial<AccessInput>, string]>([
    [{ subscription: null }, "SUBSCRIPTION_REQUIRED"],
    [{ subscription: { status: "CANCELED", planId: "PLUS" } }, "SUBSCRIPTION_REQUIRED"],
    [{ subscription: { status: "PAST_DUE", planId: "PLUS" } }, "PAYMENT_OVERDUE"],
    [{ usage: { usedMicroUsd: 5n, budgetMicroUsd: 5n } }, "USAGE_LIMIT_REACHED"],
  ])("rejects with 402 %#", (overrides, code) => {
    expect(errorOf(() => assertCanCreate(resolveAccess(input(overrides))))).toEqual({
      status: 402,
      code,
    });
  });

  it("passes an active subscriber", () => {
    expect(errorOf(() => assertCanCreate(resolveAccess(input())))).toBeNull();
  });
});

describe("assertStorageAvailable", () => {
  const access = resolveAccess(input({ storageUsedBytes: 150n * GB }));

  it("allows a file that fits the remaining quota exactly", () => {
    expect(errorOf(() => assertStorageAvailable(access, 50n * GB))).toBeNull();
  });

  it("rejects a file that does not fit with 413", () => {
    expect(errorOf(() => assertStorageAvailable(access, 50n * GB + 1n))).toEqual({
      status: 413,
      code: "STORAGE_QUOTA_EXCEEDED",
    });
  });

  it("checks the subscription before the quota", () => {
    const pastDue = resolveAccess(input({ subscription: { status: "PAST_DUE", planId: "PLUS" } }));
    expect(errorOf(() => assertStorageAvailable(pastDue, 1n))).toEqual({
      status: 402,
      code: "PAYMENT_OVERDUE",
    });
  });
});
