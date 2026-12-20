import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { createUser, resetDatabase } from "@/test/db";
import { cancelSubscription, finishCardChange, type ManageApi, type WhopReceipt } from "./manage";
import {
  cancelPlanChange,
  changePlanNow,
  chargeDueChange,
  chargeDueChanges,
  finishPlanChange,
  payDueChange,
  schedulePlanChange,
} from "./plan-change";
import { syncWhopMembership, type WhopMembership } from "./sync";

vi.mock("@/server/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("@/server/env")>();
  const overrides: Record<string, unknown> = {
    BETTER_AUTH_URL: "https://app.example.com",
    WHOP_PLAN_PLUS_MONTH: "plan_plus_m",
    WHOP_PLAN_PLUS_MONTH_NO_TRIAL: "plan_plus_m_paid",
    WHOP_PLAN_PRO_MONTH: "plan_pro_m",
    WHOP_PLAN_PRO_MONTH_NO_TRIAL: "plan_pro_m_paid",
    WHOP_PLAN_PRO_YEAR_NO_TRIAL: "plan_pro_y_paid",
  };
  return {
    env: new Proxy(env, {
      get: (target, key) =>
        typeof key === "string" && key in overrides ? overrides[key] : Reflect.get(target, key),
    }),
  };
});

const DAY = 24 * 60 * 60 * 1000;
// Relative to the real clock: the plan-change guards compare pendingFrom with
// new Date(), so a fixed period would expire and break the tests.
const START = new Date(Date.now() - 5 * DAY);
const PERIOD_END = new Date(START.getTime() + 30 * DAY);
const NOW = new Date(START.getTime() + 5 * DAY);

type Outcome = "succeeded" | "3ds" | "declined" | "processing";

function membership(overrides: Partial<WhopMembership> = {}): WhopMembership {
  return {
    id: "mem_a",
    status: "active",
    variant_id: "plan_plus_m_paid",
    member_id: "mber_1",
    user_id: "user_1",
    metadata: {},
    cancel_at_period_end: false,
    current_period_start: START.toISOString(),
    current_period_end: PERIOD_END.toISOString(),
    canceled_at: null,
    created_at: START.toISOString(),
    ...overrides,
  };
}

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
  if (outcome === "declined") {
    return {
      id,
      status: "requires_confirmation",
      next_action: null,
      last_payment_error: { message: "Your card was declined" },
    };
  }
  return { id, status: "processing", next_action: null, last_payment_error: null };
}

function fakeWhop(first: WhopMembership) {
  const memberships = new Map([[first.id, first]]);
  const payments: WhopReceipt[] = [];
  const outcomes: Outcome[] = [];
  let charged = 0;
  let clock = NOW;

  const withCard = (payment: WhopReceipt) => ({
    ...payment,
    payment_method_id: "payt_1",
    refundable: true,
  });

  const api = {
    accountId: "biz_test",
    environment: "sandbox" as const,
    retrieveMembership: vi.fn(async (id: string) => {
      const found = memberships.get(id);
      if (!found) throw new Error(`no ${id}`);
      return found;
    }),
    retrievePayment: vi.fn(async (id: string) => {
      const found = payments.find((p) => p.id === id);
      if (!found) throw new Error(`no ${id}`);
      return withCard(found);
    }),
    cancelMembership: vi.fn(async (id: string) => {
      const found = memberships.get(id);
      if (found) memberships.set(id, { ...found, status: "canceled" });
    }),
    listMembershipPayments: vi.fn(async (id: string) =>
      payments.filter((p) => p.membership_id === id).map(withCard),
    ),
    refundPayment: vi.fn(async () => {}),
    cardFingerprints: vi.fn(async () => []),
    setMembershipPeriodEnd: vi.fn(async (id: string, periodEnd: Date) => {
      const found = memberships.get(id);
      if (found) {
        memberships.set(id, { ...found, current_period_end: periodEnd.toISOString() });
      }
    }),
    setCancelAtPeriodEnd: vi.fn(async (id: string, cancel: boolean) => {
      const found = memberships.get(id);
      if (found) {
        memberships.set(id, {
          ...found,
          cancel_at_period_end: cancel,
          status: cancel ? "canceling" : "active",
        });
      }
    }),
    listMemberPayments: vi.fn(async () => payments),
    retrieveReceipt: vi.fn(async (id: string) => {
      const found = payments.find((p) => p.id === id);
      if (!found) throw new Error(`no ${id}`);
      return found;
    }),
    receiptPdfUrl: vi.fn(async (id: string) => `https://files.example.com/${id}.pdf`),
    retryPayment: vi.fn(async () => {}),
    listCards: vi.fn(async () => []),
    createCardSetup: vi.fn(async () => ({ id: "ch_setup" })),
    retrieveSetupIntent: vi.fn(async (id: string) => ({
      id,
      status: "succeeded",
      created_at: clock.toISOString(),
      member_id: "mber_1",
      payment_method_id: "payt_new",
      metadata: { elevate_user_id: first.metadata?.elevate_user_id ?? null },
    })),
    recentSetupIntents: vi.fn(async () => []),
    setMembershipCard: vi.fn(async () => {}),
    chargeSavedCard: vi.fn(
      async (body: { variant_id: string; metadata: Record<string, string> }) => {
        charged += 1;
        const outcome = outcomes.shift() ?? "succeeded";
        const id = `pay_change_${charged}`;
        const paid = outcome === "succeeded";
        const membershipId = paid ? `mem_new_${charged}` : null;
        if (membershipId) {
          const trial = !body.variant_id.endsWith("_paid");
          memberships.set(membershipId, {
            ...membership({
              id: membershipId,
              variant_id: body.variant_id,
              status: trial ? "trialing" : "active",
              current_period_start: clock.toISOString(),
              current_period_end: new Date(clock.getTime() + (trial ? 7 : 30) * DAY).toISOString(),
              created_at: clock.toISOString(),
            }),
          });
        }
        payments.push({
          id,
          status: paid ? "paid" : "open",
          substatus: paid ? "succeeded" : "failed",
          membership_id: membershipId,
          member_id: "mber_1",
          metadata: body.metadata,
          created_at: clock.toISOString(),
          paid_at: paid ? clock.toISOString() : null,
          billing_reason: "subscription_create",
          total: { currency: "usd", amount: "125.00" },
          presentment_total: null,
          retryable: false,
          payment_instrument: { display_name: "Visa •••• 4242" },
        });
        statuses.set(id, outcome);
        return { id };
      },
    ),
    paymentStatus: vi.fn(async (id: string) => statusOf(id, statuses.get(id) ?? "succeeded")),
  } satisfies ManageApi;
  const statuses = new Map<string, Outcome>();

  return {
    api,
    memberships,
    payments,
    next: (...next: Outcome[]) => outcomes.push(...next),
    end: (id: string) => {
      const found = memberships.get(id);
      if (found) memberships.set(id, { ...found, status: "canceled" });
    },
    at: (date: Date) => {
      clock = date;
    },
  };
}

async function subscribed(overrides: Partial<WhopMembership> = {}) {
  const user = await createUser();
  const whop = fakeWhop(membership({ metadata: { elevate_user_id: user.id }, ...overrides }));
  await syncWhopMembership("mem_a", whop.api, START);
  await prisma.user.update({ where: { id: user.id }, data: { whopPaymentMethodId: "payt_1" } });
  return { user, whop };
}

const subscriptionOf = (userId: string) =>
  prisma.subscription.findUniqueOrThrow({ where: { userId } });

beforeEach(() => resetDatabase());
afterAll(() => prisma.$disconnect());

describe("changePlanNow", () => {
  it("charges the new plan in full, moves the subscription to it and closes the old one", async () => {
    const { user, whop } = await subscribed();
    const before = await subscriptionOf(user.id);

    const result = await changePlanNow(user.id, { planId: "PRO", interval: "MONTH" }, whop.api);

    expect(result).toEqual({ status: "changed" });
    expect(whop.api.chargeSavedCard).toHaveBeenCalledWith({
      account_id: "biz_test",
      member_id: "mber_1",
      payment_method_id: "payt_1",
      variant_id: "plan_pro_m_paid",
      metadata: {
        elevate_user_id: user.id,
        elevate_purpose: "plan_change",
        elevate_plan: "PRO",
        elevate_interval: "MONTH",
      },
      off_session: false,
      return_url: "https://app.example.com/billing?change=done",
    });
    const after = await subscriptionOf(user.id);
    expect(after).toMatchObject({
      providerSubscriptionId: "mem_new_1",
      planId: "PRO",
      interval: "MONTH",
      status: "ACTIVE",
      weekAnchorAt: before.weekAnchorAt,
    });
    expect(whop.api.cancelMembership).toHaveBeenCalledWith("mem_a");
    expect(whop.api.refundPayment).not.toHaveBeenCalled();
  });

  it("sends the buyer to the bank when it asks to confirm, and changes nothing until then", async () => {
    const { user, whop } = await subscribed();
    whop.next("3ds");

    const result = await changePlanNow(user.id, { planId: "PRO", interval: "MONTH" }, whop.api);

    expect(result).toEqual({ status: "action", url: "https://bank.example.com/3ds" });
    expect(await subscriptionOf(user.id)).toMatchObject({
      providerSubscriptionId: "mem_a",
      planId: "PLUS",
    });
    expect(whop.api.cancelMembership).not.toHaveBeenCalled();
  });

  it("keeps the old plan when the card is declined", async () => {
    const { user, whop } = await subscribed();
    whop.next("declined");

    const result = await changePlanNow(user.id, { planId: "PRO", interval: "MONTH" }, whop.api);

    expect(result).toEqual({ status: "failed", message: "Your card was declined" });
    expect((await subscriptionOf(user.id)).planId).toBe("PLUS");
  });

  it("refuses the plan the account already has and a change while a payment is past due", async () => {
    const { user, whop } = await subscribed();
    await expect(
      changePlanNow(user.id, { planId: "PLUS", interval: "MONTH" }, whop.api),
    ).rejects.toMatchObject({ details: { code: "SAME_PLAN" } });

    await prisma.subscription.update({
      where: { userId: user.id },
      data: { status: "PAST_DUE", pastDueSince: NOW },
    });
    await expect(
      changePlanNow(user.id, { planId: "PRO", interval: "MONTH" }, whop.api),
    ).rejects.toMatchObject({ details: { code: "PAYMENT_PAST_DUE" } });
    expect(whop.api.chargeSavedCard).not.toHaveBeenCalled();
  });

  it("switches a trial right away without a charge and keeps the day the trial ends", async () => {
    const trialEnd = new Date(START.getTime() + 7 * DAY);
    const { user, whop } = await subscribed({
      status: "trialing",
      variant_id: "plan_plus_m",
      current_period_end: trialEnd.toISOString(),
    });

    await changePlanNow(user.id, { planId: "PRO", interval: "MONTH" }, whop.api);

    expect(whop.api.chargeSavedCard).toHaveBeenCalledWith(
      expect.objectContaining({ variant_id: "plan_pro_m" }),
    );
    expect(whop.api.setMembershipPeriodEnd).toHaveBeenCalledWith("mem_new_1", trialEnd);
    expect(await subscriptionOf(user.id)).toMatchObject({
      providerSubscriptionId: "mem_new_1",
      planId: "PRO",
      status: "TRIALING",
      trialStart: START,
      trialEnd,
      currentPeriodEnd: trialEnd,
    });
    const claim = await prisma.trialClaim.findUniqueOrThrow({ where: { userId: user.id } });
    expect(claim.deniedAt).toBeNull();
  });

  it("drops a change planned for later when the account switches right away", async () => {
    const { user, whop } = await subscribed();
    await schedulePlanChange(user.id, { planId: "PRO", interval: "YEAR" }, whop.api);

    await changePlanNow(user.id, { planId: "PRO", interval: "MONTH" }, whop.api);

    expect(await subscriptionOf(user.id)).toMatchObject({
      planId: "PRO",
      interval: "MONTH",
      pendingPlanId: null,
      pendingFrom: null,
    });
  });
});

describe("finishPlanChange", () => {
  it("applies the latest plan change of the account once the bank confirmed it", async () => {
    const { user, whop } = await subscribed();
    whop.next("3ds");
    await changePlanNow(user.id, { planId: "PRO", interval: "MONTH" }, whop.api);
    whop.payments[0] = { ...whop.payments[0], membership_id: "mem_a2", status: "paid" };
    whop.memberships.set(
      "mem_a2",
      membership({ id: "mem_a2", variant_id: "plan_pro_m_paid", created_at: NOW.toISOString() }),
    );
    whop.api.paymentStatus.mockResolvedValueOnce({
      id: "pay_change_1",
      status: "succeeded",
      next_action: null,
      last_payment_error: null,
    });

    const result = await finishPlanChange(user.id, whop.api, NOW);

    expect(result).toEqual({ status: "changed" });
    expect((await subscriptionOf(user.id)).providerSubscriptionId).toBe("mem_a2");
  });

  it("finds nothing for another account or an old change", async () => {
    const { user, whop } = await subscribed();
    await changePlanNow(user.id, { planId: "PRO", interval: "MONTH" }, whop.api);
    const other = await createUser();

    await expect(finishPlanChange(other.id, whop.api, NOW)).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      finishPlanChange(user.id, whop.api, new Date(NOW.getTime() + 2 * 60 * 60 * 1000)),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("schedulePlanChange", () => {
  it("lets the old plan run to the end of the period and remembers the next one", async () => {
    const { user, whop } = await subscribed();

    await schedulePlanChange(user.id, { planId: "PRO", interval: "MONTH" }, whop.api);

    expect(whop.api.setCancelAtPeriodEnd).toHaveBeenCalledWith("mem_a", true);
    expect(whop.api.chargeSavedCard).not.toHaveBeenCalled();
    expect(await subscriptionOf(user.id)).toMatchObject({
      planId: "PLUS",
      status: "ACTIVE",
      cancelAtPeriodEnd: true,
      pendingPlanId: "PRO",
      pendingInterval: "MONTH",
      pendingFrom: PERIOD_END,
    });
  });

  it("is only for paid periods", async () => {
    const { user, whop } = await subscribed({ status: "trialing", variant_id: "plan_plus_m" });

    await expect(
      schedulePlanChange(user.id, { planId: "PRO", interval: "MONTH" }, whop.api),
    ).rejects.toMatchObject({ details: { code: "CHANGE_NOW_ONLY" } });
  });

  it("can be called off, and the old plan renews again", async () => {
    const { user, whop } = await subscribed();
    await schedulePlanChange(user.id, { planId: "PRO", interval: "MONTH" }, whop.api);

    await cancelPlanChange(user.id, whop.api);

    expect(whop.api.setCancelAtPeriodEnd).toHaveBeenLastCalledWith("mem_a", false);
    expect(await subscriptionOf(user.id)).toMatchObject({
      cancelAtPeriodEnd: false,
      pendingPlanId: null,
      pendingFrom: null,
    });
  });

  it("is dropped when the subscription is canceled", async () => {
    const { user, whop } = await subscribed();
    await schedulePlanChange(user.id, { planId: "PRO", interval: "MONTH" }, whop.api);

    await cancelSubscription(user.id, whop.api);

    expect(await subscriptionOf(user.id)).toMatchObject({
      cancelAtPeriodEnd: true,
      pendingPlanId: null,
    });
  });

  it("keeps access while the old plan ends and the new one is still to be charged", async () => {
    const { user, whop } = await subscribed();
    await schedulePlanChange(user.id, { planId: "PRO", interval: "MONTH" }, whop.api);
    whop.end("mem_a");

    await syncWhopMembership("mem_a", whop.api, PERIOD_END);

    expect(await subscriptionOf(user.id)).toMatchObject({
      status: "ACTIVE",
      endedAt: null,
      filesDeleteAt: null,
      pendingPlanId: "PRO",
    });
  });
});

describe("chargeDueChange", () => {
  async function due() {
    const setup = await subscribed();
    await schedulePlanChange(setup.user.id, { planId: "PRO", interval: "MONTH" }, setup.whop.api);
    setup.whop.end("mem_a");
    await syncWhopMembership("mem_a", setup.whop.api, PERIOD_END);
    return setup;
  }

  it("waits until the old period ends", async () => {
    const { user, whop } = await subscribed();
    await schedulePlanChange(user.id, { planId: "PRO", interval: "MONTH" }, whop.api);

    expect(await chargeDueChange(await subscriptionOf(user.id), whop.api, NOW)).toBe("not due");
    expect(whop.api.chargeSavedCard).not.toHaveBeenCalled();
  });

  it("charges the saved card without the buyer and moves to the new plan in the same week", async () => {
    const { user, whop } = await due();
    const before = await subscriptionOf(user.id);
    const at = new Date(PERIOD_END.getTime() + 30 * 60 * 1000);
    whop.at(at);

    const results = await chargeDueChanges(whop.api, at);

    expect(results).toEqual({ checked: 1, results: { [before.id]: "changed" } });
    expect(whop.api.chargeSavedCard).toHaveBeenCalledWith(
      expect.objectContaining({ variant_id: "plan_pro_m_paid", off_session: true }),
    );
    expect(whop.api.chargeSavedCard.mock.calls[0][0]).not.toHaveProperty(
      "return_url",
      expect.any(String),
    );
    expect(await subscriptionOf(user.id)).toMatchObject({
      providerSubscriptionId: "mem_new_1",
      planId: "PRO",
      status: "ACTIVE",
      weekAnchorAt: before.weekAnchorAt,
      pendingPlanId: null,
    });
  });

  it("gives the account the same days as a failed payment, retries daily, then ends it", async () => {
    const { user, whop } = await due();
    whop.next("declined", "declined");
    const first = new Date(PERIOD_END.getTime() + 30 * 60 * 1000);

    expect(await chargeDueChange(await subscriptionOf(user.id), whop.api, first)).toBe("past due");
    expect(await subscriptionOf(user.id)).toMatchObject({
      status: "PAST_DUE",
      pastDueSince: PERIOD_END,
    });

    const later = new Date(first.getTime() + 2 * 60 * 60 * 1000);
    expect(await chargeDueChange(await subscriptionOf(user.id), whop.api, later)).toBe("waiting");
    expect(whop.api.chargeSavedCard).toHaveBeenCalledTimes(1);

    const nextDay = new Date(first.getTime() + DAY);
    expect(await chargeDueChange(await subscriptionOf(user.id), whop.api, nextDay)).toBe(
      "past due",
    );
    expect(whop.api.chargeSavedCard).toHaveBeenCalledTimes(2);

    const end = new Date(PERIOD_END.getTime() + 5 * DAY);
    expect(await chargeDueChange(await subscriptionOf(user.id), whop.api, end)).toBe("ended");
    expect(await subscriptionOf(user.id)).toMatchObject({
      status: "CANCELED",
      endedAt: end,
      filesDeleteAt: new Date(end.getTime() + 7 * DAY),
      pendingPlanId: null,
    });
  });

  it("charges again right away when the account saves a new card", async () => {
    const { user, whop } = await due();
    whop.next("declined");
    const first = new Date(PERIOD_END.getTime() + 30 * 60 * 1000);
    await chargeDueChange(await subscriptionOf(user.id), whop.api, first);
    const soon = new Date(first.getTime() + 60 * 60 * 1000);
    whop.at(soon);

    const result = await finishCardChange(user.id, "sint_1", whop.api, soon);

    expect(result).toEqual({ status: "saved", retried: true });
    expect(whop.api.setMembershipCard).not.toHaveBeenCalled();
    expect(whop.api.chargeSavedCard).toHaveBeenLastCalledWith(
      expect.objectContaining({ payment_method_id: "payt_new" }),
    );
    expect(await subscriptionOf(user.id)).toMatchObject({ planId: "PRO", status: "ACTIVE" });
  });

  it("lets the account pay a past due change itself, with the bank step if needed", async () => {
    const { user, whop } = await due();
    whop.next("declined");
    const first = new Date(PERIOD_END.getTime() + 60 * 1000);
    await chargeDueChange(await subscriptionOf(user.id), whop.api, first);

    const result = await payDueChange(user.id, whop.api, first);

    expect(result).toEqual({ status: "changed" });
    expect(whop.api.chargeSavedCard).toHaveBeenLastCalledWith(
      expect.objectContaining({ variant_id: "plan_pro_m_paid", off_session: false }),
    );
    expect(await subscriptionOf(user.id)).toMatchObject({
      planId: "PRO",
      status: "ACTIVE",
      pastDueSince: null,
    });
  });
});
