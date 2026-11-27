import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import type { SubscriptionStatus } from "@/server/generated/prisma/client";
import { grantAccess } from "@/server/modules/grants";
import { billingOwnerOf, currentUsagePeriod } from "@/server/modules/usage/period";
import { getUsageSummary } from "@/server/modules/usage/summary";
import { createUser, resetDatabase } from "@/test/db";
import { syncWhopPayment, type WhopPayment } from "./sync";
import {
  activateUsageReset,
  buyUsageReset,
  expireUsageResets,
  finishUsageReset,
  usageResets,
  type UsageResetApi,
} from "./usage-reset";

vi.mock("@/server/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("@/server/env")>();
  const overrides: Record<string, unknown> = {
    BILLING_ENABLED: true,
    BETTER_AUTH_URL: "https://app.example.com",
    WHOP_API_KEY: "apik_test",
    WHOP_ENVIRONMENT: "sandbox",
    WHOP_ACCOUNT_ID: "biz_test",
    WHOP_PLAN_RESET_PLUS: "plan_reset_plus",
    WHOP_PLAN_RESET_PRO: "plan_reset_pro",
    WHOP_PLAN_RESET_MAX: "",
  };
  return {
    env: new Proxy(env, {
      get: (target, key) =>
        typeof key === "string" && key in overrides ? overrides[key] : Reflect.get(target, key),
    }),
  };
});

const DAY = 24 * 60 * 60 * 1000;
const START = new Date("2026-11-20T10:00:00Z");
const NOW = new Date("2026-11-25T10:00:00Z");
const USED = 4_000_000n;
const HELD = 500_000n;
const LATER = new Date(NOW.getTime() + 60_000);

type Outcome = "succeeded" | "3ds" | "declined";

function statusOf(id: string, outcome: Outcome) {
  if (outcome === "succeeded") {
    return { id, status: "succeeded", next_action: null, last_payment_error: null };
  }
  if (outcome === "3ds") {
    return {
      id,
      status: "requires_action",
      next_action: { type: "redirect", data: { url: "https://bank.example.com/3ds" } },
      last_payment_error: null,
    };
  }
  return {
    id,
    status: "requires_confirmation",
    next_action: null,
    last_payment_error: { message: "Your card was declined" },
  };
}

function fakeWhop() {
  const payments = new Map<string, WhopPayment>();
  const statuses = new Map<string, Outcome>();
  let next = 1;
  const api = {
    accountId: "biz_test",
    listCards: vi.fn(async () => []),
    chargeSavedCard: vi.fn(async (body: { metadata?: Record<string, string> }) => {
      const id = `pay_${next++}`;
      payments.set(id, {
        id,
        status: "paid",
        membership_id: `mem_reset_${id}`,
        payment_method_id: "payt_1",
        metadata: body.metadata ?? null,
        refundable: true,
        total: { amount: "25.00" },
      });
      statuses.set(id, api.nextOutcome);
      return { id };
    }),
    paymentStatus: vi.fn(async (id: string) => statusOf(id, statuses.get(id) ?? "succeeded")),
    retrievePayment: vi.fn(async (id: string) => {
      const found = payments.get(id);
      if (!found) throw new Error(`no ${id}`);
      const outcome = statuses.get(id);
      return outcome === "succeeded" ? found : { ...found, status: "open" };
    }),
    cancelMembership: vi.fn(async () => {}),
    nextOutcome: "succeeded" as Outcome,
  };
  return {
    api: api as typeof api & UsageResetApi,
    settle: (id: string, outcome: Outcome) => statuses.set(id, outcome),
    syncApi: {
      retrievePayment: api.retrievePayment,
      cancelMembership: api.cancelMembership,
      retrieveMembership: vi.fn(),
      listMembershipPayments: vi.fn(async () => []),
      refundPayment: vi.fn(),
      cardFingerprints: vi.fn(async () => []),
      setMembershipPeriodEnd: vi.fn(),
    },
  };
}

async function subscriber(status: SubscriptionStatus = "ACTIVE", planId = "PLUS") {
  const user = await createUser();
  await prisma.user.update({
    where: { id: user.id },
    data: { whopMemberId: `mber_${user.id}`, whopPaymentMethodId: "payt_1" },
  });
  await prisma.subscription.create({
    data: {
      userId: user.id,
      providerSubscriptionId: `mem_${user.id}`,
      planId,
      interval: "MONTH",
      status: "ACTIVE",
      currentPeriodStart: START,
      currentPeriodEnd: new Date(START.getTime() + 30 * DAY),
      weekAnchorAt: START,
    },
  });
  const period = await currentUsagePeriod(await billingOwnerOf(user.id, NOW), NOW);
  await prisma.subscription.update({
    where: { userId: user.id },
    data: { status, pastDueSince: status === "PAST_DUE" ? NOW : null },
  });
  await prisma.usagePeriod.update({
    where: { id: period!.id },
    data: { usedMicroUsd: USED, heldMicroUsd: HELD },
  });
  await prisma.usageEntry.create({
    data: {
      userId: user.id,
      periodId: period!.id,
      type: "DEBIT",
      kind: "CHAT",
      amountMicroUsd: USED,
      costMicroUsd: 1_200_000n,
      usedAfterMicroUsd: USED,
    },
  });
  return { user, periodId: period!.id };
}

beforeEach(() => resetDatabase());
afterAll(() => prisma.$disconnect());

async function usedOf(periodId: string) {
  return (await prisma.usagePeriod.findUniqueOrThrow({ where: { id: periodId } })).usedMicroUsd;
}

async function bought(userId: string, api: UsageResetApi, now = NOW) {
  const result = await buyUsageReset(userId, api, now);
  if (result.status !== "bought") throw new Error(`not bought: ${result.status}`);
  return result.resetId;
}

describe("usageResets", () => {
  it("prices the reset by the plan of an open subscription", async () => {
    const { user } = await subscriber("ACTIVE", "PRO");
    expect(await usageResets(user.id, NOW)).toEqual({
      offer: { planId: "PRO", priceMicroUsd: 50_000_000 },
      full: false,
      stored: [],
    });
  });

  it("offers it during the trial", async () => {
    const { user } = await subscriber("TRIALING");
    expect((await usageResets(user.id, NOW))?.offer).toMatchObject({ planId: "PLUS" });
  });

  it("offers nothing while a payment is overdue, without a subscription or on a grant", async () => {
    const { user: overdue } = await subscriber("PAST_DUE");
    const nobody = await createUser();
    const { user: granted } = await subscriber("ACTIVE");
    await grantAccess({ email: granted.email, plan: "PRO" }, START);

    expect(await usageResets(overdue.id, NOW)).toBeNull();
    expect(await usageResets(nobody.id, NOW)).toBeNull();
    expect(await usageResets(granted.id, NOW)).toBeNull();
  });

  it("does not sell it when Whop has no reset for the plan", async () => {
    const { user } = await subscriber("ACTIVE", "MAX");
    expect((await usageResets(user.id, NOW))?.offer).toBeNull();
  });
});

describe("buyUsageReset", () => {
  it("charges the saved card and keeps the reset for two weeks without touching the week", async () => {
    const { user, periodId } = await subscriber();
    const { api } = fakeWhop();

    const resetId = await bought(user.id, api);

    expect(api.chargeSavedCard).toHaveBeenCalledWith({
      account_id: "biz_test",
      member_id: `mber_${user.id}`,
      payment_method_id: "payt_1",
      variant_id: "plan_reset_plus",
      metadata: { elevate_user_id: user.id, elevate_purpose: "usage_reset", elevate_plan: "PLUS" },
      off_session: false,
      return_url: "https://app.example.com/usage?reset=done",
    });
    expect(await usedOf(periodId)).toBe(USED);
    expect(await prisma.usageReset.findUniqueOrThrow({ where: { id: resetId } })).toMatchObject({
      planId: "PLUS",
      priceMicroUsd: 25_000_000n,
      providerPaymentId: "pay_1",
      status: "PAID",
      paidAt: NOW,
      expiresAt: new Date(NOW.getTime() + 14 * DAY),
      periodId: null,
    });
    expect(api.cancelMembership).toHaveBeenCalledWith("mem_reset_pay_1");
    expect((await usageResets(user.id, NOW))?.stored).toEqual([
      { id: resetId, planId: "PLUS", expiresAt: new Date(NOW.getTime() + 14 * DAY), usable: true },
    ]);
  });

  it("sends the buyer to the bank and keeps the reset once the payment is confirmed", async () => {
    const { user } = await subscriber();
    const { api, settle } = fakeWhop();
    api.nextOutcome = "3ds";

    expect(await buyUsageReset(user.id, api, NOW)).toEqual({
      status: "action",
      url: "https://bank.example.com/3ds",
    });
    expect((await usageResets(user.id, NOW))?.stored).toEqual([]);

    settle("pay_1", "succeeded");
    expect(await finishUsageReset(user.id, api, NOW)).toMatchObject({ status: "bought" });
    expect((await usageResets(user.id, NOW))?.stored).toHaveLength(1);
  });

  it("keeps nothing when the card is declined", async () => {
    const { user } = await subscriber();
    const { api } = fakeWhop();
    api.nextOutcome = "declined";

    expect(await buyUsageReset(user.id, api, NOW)).toEqual({
      status: "failed",
      message: "Your card was declined",
    });
    expect((await prisma.usageReset.findFirstOrThrow({ where: { userId: user.id } })).status).toBe(
      "FAILED",
    );
    expect((await usageResets(user.id, NOW))?.stored).toEqual([]);
    expect(await finishUsageReset(user.id, api, NOW)).toMatchObject({ status: "failed" });
  });

  it("sells no more than three unused resets", async () => {
    const { user } = await subscriber();
    const { api } = fakeWhop();
    for (let i = 0; i < 3; i++) await bought(user.id, api);

    expect((await usageResets(user.id, NOW))?.full).toBe(true);
    await expect(buyUsageReset(user.id, api, NOW)).rejects.toMatchObject({
      status: 422,
      details: { code: "USAGE_RESET_LIMIT" },
    });
    expect(api.chargeSavedCard).toHaveBeenCalledTimes(3);
  });

  it("counts a charge still waiting for the bank towards the three", async () => {
    const { user } = await subscriber();
    const { api } = fakeWhop();
    await bought(user.id, api);
    await bought(user.id, api);
    api.nextOutcome = "3ds";
    await buyUsageReset(user.id, api, NOW);

    expect((await usageResets(user.id, NOW))?.full).toBe(true);
  });

  it("refuses while a payment is overdue", async () => {
    const { user } = await subscriber("PAST_DUE");
    const { api } = fakeWhop();

    await expect(buyUsageReset(user.id, api, NOW)).rejects.toMatchObject({
      status: 422,
      details: { code: "USAGE_RESET_UNAVAILABLE" },
    });
    expect(api.chargeSavedCard).not.toHaveBeenCalled();
  });
});

describe("activateUsageReset", () => {
  it("starts the week again from zero and uses the reset up", async () => {
    const { user, periodId } = await subscriber();
    const { api } = fakeWhop();
    const resetId = await bought(user.id, api);

    expect(await activateUsageReset(user.id, resetId, LATER)).toEqual({ status: "applied" });

    const period = await prisma.usagePeriod.findUniqueOrThrow({ where: { id: periodId } });
    expect(period).toMatchObject({ usedMicroUsd: 0n, heldMicroUsd: HELD, lastResetAt: LATER });
    expect(
      await prisma.usageEntry.findFirstOrThrow({ where: { periodId, type: "RESET" } }),
    ).toMatchObject({ amountMicroUsd: -USED, usedAfterMicroUsd: 0n });
    expect(await prisma.usageReset.findUniqueOrThrow({ where: { id: resetId } })).toMatchObject({
      status: "APPLIED",
      appliedAt: LATER,
      periodId,
    });
    expect((await usageResets(user.id, LATER))?.stored).toEqual([]);
  });

  it("does nothing more when the same reset is used twice", async () => {
    const { user, periodId } = await subscriber();
    const { api } = fakeWhop();
    const resetId = await bought(user.id, api);
    await activateUsageReset(user.id, resetId, LATER);
    await prisma.usagePeriod.update({ where: { id: periodId }, data: { usedMicroUsd: 1_000n } });

    expect(await activateUsageReset(user.id, resetId, LATER)).toEqual({ status: "applied" });
    expect(await usedOf(periodId)).toBe(1_000n);
    expect(await prisma.usageEntry.count({ where: { periodId, type: "RESET" } })).toBe(1);
  });

  it("refuses a reset after its two weeks and one of another account", async () => {
    const { user, periodId } = await subscriber();
    const { user: other } = await subscriber();
    const { api } = fakeWhop();
    const resetId = await bought(user.id, api);

    await expect(
      activateUsageReset(user.id, resetId, new Date(NOW.getTime() + 15 * DAY)),
    ).rejects.toMatchObject({ status: 422, details: { code: "USAGE_RESET_EXPIRED" } });
    await expect(activateUsageReset(other.id, resetId, LATER)).rejects.toMatchObject({
      status: 404,
    });
    expect(await usedOf(periodId)).toBe(USED);
  });

  it("uses a reset on a cheaper plan, but keeps it waiting on a dearer one", async () => {
    const { user, periodId } = await subscriber("ACTIVE", "PRO");
    const { api } = fakeWhop();
    const proReset = await bought(user.id, api);

    await prisma.subscription.update({ where: { userId: user.id }, data: { planId: "MAX" } });
    expect((await usageResets(user.id, LATER))?.stored).toMatchObject([
      { id: proReset, planId: "PRO", usable: false },
    ]);
    await expect(activateUsageReset(user.id, proReset, LATER)).rejects.toMatchObject({
      status: 422,
      details: { code: "USAGE_RESET_OTHER_PLAN" },
    });
    expect(await usedOf(periodId)).toBe(USED);

    await prisma.subscription.update({ where: { userId: user.id }, data: { planId: "PLUS" } });
    expect((await usageResets(user.id, LATER))?.stored).toMatchObject([{ usable: true }]);
    expect(await activateUsageReset(user.id, proReset, LATER)).toEqual({ status: "applied" });
  });

  it("refuses while a payment is overdue, and works again once it is paid", async () => {
    const { user } = await subscriber();
    const { api } = fakeWhop();
    const resetId = await bought(user.id, api);
    await prisma.subscription.update({
      where: { userId: user.id },
      data: { status: "PAST_DUE", pastDueSince: NOW },
    });

    await expect(activateUsageReset(user.id, resetId, LATER)).rejects.toMatchObject({
      details: { code: "USAGE_RESET_UNAVAILABLE" },
    });

    await prisma.subscription.update({
      where: { userId: user.id },
      data: { status: "ACTIVE", pastDueSince: null },
    });
    expect(await activateUsageReset(user.id, resetId, LATER)).toEqual({ status: "applied" });
  });
});

describe("expireUsageResets", () => {
  it("burns resets after two weeks and when the subscription has ended", async () => {
    const { api } = fakeWhop();
    const { user: early } = await subscriber();
    const old = await bought(early.id, api, new Date(NOW.getTime() - 15 * DAY));
    const fresh = await bought(early.id, api);
    const { user: ended } = await subscriber();
    const left = await bought(ended.id, api);
    await prisma.subscription.update({
      where: { userId: ended.id },
      data: { status: "CANCELED", endedAt: NOW },
    });
    const { user: overdue } = await subscriber();
    const waiting = await bought(overdue.id, api);
    await prisma.subscription.update({
      where: { userId: overdue.id },
      data: { status: "PAST_DUE", pastDueSince: NOW },
    });

    expect(await expireUsageResets(LATER)).toEqual({ expired: 2 });

    const statuses = Object.fromEntries(
      (await prisma.usageReset.findMany()).map((reset) => [reset.id, reset.status]),
    );
    expect(statuses).toEqual({
      [old]: "EXPIRED",
      [fresh]: "PAID",
      [left]: "EXPIRED",
      [waiting]: "PAID",
    });
  });
});

describe("usage reset webhooks", () => {
  it("keeps a paid reset once, however many times Whop reports it", async () => {
    const { user } = await subscriber();
    const { api, settle, syncApi } = fakeWhop();
    api.nextOutcome = "3ds";
    await buyUsageReset(user.id, api, NOW);
    settle("pay_1", "succeeded");

    expect(await syncWhopPayment("pay_1", syncApi, NOW)).toMatchObject({
      outcome: "usage reset",
      bought: true,
    });
    expect(await syncWhopPayment("pay_1", syncApi, LATER)).toMatchObject({
      outcome: "usage reset",
      bought: false,
    });
    expect(await prisma.usageReset.findFirstOrThrow({ where: { userId: user.id } })).toMatchObject({
      status: "PAID",
      paidAt: NOW,
    });
    expect(syncApi.retrieveMembership).not.toHaveBeenCalled();
  });

  it("does not bring back a used reset when Whop reports it again", async () => {
    const { user } = await subscriber();
    const { api, syncApi } = fakeWhop();
    const resetId = await bought(user.id, api);
    await activateUsageReset(user.id, resetId, LATER);

    await syncWhopPayment("pay_1", syncApi, LATER);

    expect((await prisma.usageReset.findUniqueOrThrow({ where: { id: resetId } })).status).toBe(
      "APPLIED",
    );
  });

  it("keeps a reset whose webhook comes before the charge is recorded", async () => {
    const { user, periodId } = await subscriber();
    const { syncApi } = fakeWhop();
    syncApi.retrievePayment.mockImplementation(async (id: string) => ({
      id,
      status: "paid",
      membership_id: "mem_reset_early",
      payment_method_id: "payt_1",
      metadata: { elevate_user_id: user.id, elevate_purpose: "usage_reset", elevate_plan: "PLUS" },
      refundable: true,
      total: { amount: "25.00" },
    }));

    await syncWhopPayment("pay_early", syncApi, NOW);

    expect(await prisma.usageReset.findFirstOrThrow({ where: { userId: user.id } })).toMatchObject({
      providerPaymentId: "pay_early",
      status: "PAID",
    });
    expect(await usedOf(periodId)).toBe(USED);
    expect(syncApi.retrieveMembership).not.toHaveBeenCalled();
  });

  it("does not keep an unpaid reset", async () => {
    const { user } = await subscriber();
    const { syncApi } = fakeWhop();
    syncApi.retrievePayment.mockImplementation(async (id: string) => ({
      id,
      status: "open",
      membership_id: null,
      payment_method_id: "payt_1",
      metadata: { elevate_user_id: user.id, elevate_purpose: "usage_reset", elevate_plan: "PLUS" },
      refundable: false,
      total: { amount: "25.00" },
    }));

    expect(await syncWhopPayment("pay_open", syncApi, NOW)).toMatchObject({ outcome: "ignored" });
    expect(await prisma.usageReset.count({ where: { userId: user.id } })).toBe(0);
  });
});

describe("usage summary after a reset", () => {
  it("shows only what was used since the reset, and keeps the history", async () => {
    const { user, periodId } = await subscriber();
    const { api } = fakeWhop();
    await activateUsageReset(user.id, await bought(user.id, api), NOW);
    await prisma.usageEntry.create({
      data: {
        userId: user.id,
        periodId,
        type: "DEBIT",
        kind: "PROXY",
        amountMicroUsd: 1_000_000n,
        costMicroUsd: 800_000n,
        usedAfterMicroUsd: 1_000_000n,
      },
    });

    const summary = await getUsageSummary(user.id, { recent: true, now: NOW });

    expect(summary.byKind.CHAT).toBe(0);
    expect(summary.byKind.PROXY).toBeGreaterThan(0);
    expect(summary.recent.map((entry) => entry.type)).toEqual(["DEBIT", "RESET", "DEBIT"]);
  });

  it("counts from the latest reset when the week is reset twice", async () => {
    const { user, periodId } = await subscriber();
    const { api } = fakeWhop();
    const first = await bought(user.id, api);
    const second = await bought(user.id, api);
    await activateUsageReset(user.id, first, NOW);
    await prisma.usageEntry.create({
      data: {
        userId: user.id,
        periodId,
        type: "DEBIT",
        kind: "CHAT",
        amountMicroUsd: 2_000_000n,
        costMicroUsd: 600_000n,
        usedAfterMicroUsd: 2_000_000n,
      },
    });
    await prisma.usagePeriod.update({
      where: { id: periodId },
      data: { usedMicroUsd: 2_000_000n },
    });
    await activateUsageReset(user.id, second, LATER);

    const summary = await getUsageSummary(user.id, { now: NOW });

    expect(summary.usedShare).toBe(0);
    expect(summary.byKind.CHAT).toBe(0);
    expect(await prisma.usageEntry.count({ where: { periodId, type: "RESET" } })).toBe(2);
  });
});
