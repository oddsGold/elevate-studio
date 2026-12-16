import { WhopError } from "@whop/sdk";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { createUser, resetDatabase } from "@/test/db";
import {
  cancelSubscription,
  cancelSubscriptionNow,
  currentCard,
  finishCardChange,
  listBillingPayments,
  payFailedPayment,
  receiptUrl,
  refundBillingPayment,
  resumeSubscription,
  startCardChange,
  type ManageApi,
  type WhopCard,
  type WhopPaymentStatus,
  type WhopReceipt,
  type WhopSetupIntent,
} from "./manage";
import { syncWhopMembership, type WhopMembership } from "./sync";

vi.mock("@/server/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("@/server/env")>();
  const overrides: Record<string, unknown> = {
    BETTER_AUTH_URL: "https://app.example.com",
    WHOP_PLAN_PLUS_MONTH: "plan_plus_m",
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
const NOW = new Date("2026-11-23T10:00:00Z");
const USD = (amount: string) => ({ currency: "usd", amount });

function membership(userId: string, overrides: Partial<WhopMembership> = {}): WhopMembership {
  return {
    id: "mem_a",
    status: "active",
    variant_id: "plan_plus_m",
    member_id: "mber_1",
    user_id: "user_1",
    metadata: { elevate_user_id: userId },
    cancel_at_period_end: false,
    current_period_start: START.toISOString(),
    current_period_end: new Date(START.getTime() + 30 * DAY).toISOString(),
    canceled_at: null,
    created_at: START.toISOString(),
    ...overrides,
  };
}

function receipt(userId: string, overrides: Partial<WhopReceipt> = {}): WhopReceipt {
  return {
    id: "pay_1",
    status: "paid",
    substatus: "succeeded",
    membership_id: "mem_a",
    member_id: "mber_1",
    metadata: { elevate_user_id: userId },
    created_at: START.toISOString(),
    paid_at: START.toISOString(),
    billing_reason: "subscription_create",
    total: USD("79.38"),
    presentment_total: { currency: "huf", amount: "27537.78" },
    retryable: false,
    payment_instrument: { display_name: "Visa •••• 4242" },
    ...overrides,
  };
}

function card(id: string, last4: string, createdAt: string): WhopCard {
  return {
    id,
    created_at: createdAt,
    card: { brand: "visa", last4, exp_month: 12, exp_year: 2030, expired: false },
  };
}

function setupIntent(userId: string, overrides: Partial<WhopSetupIntent> = {}): WhopSetupIntent {
  return {
    id: "sint_1",
    status: "succeeded",
    created_at: NOW.toISOString(),
    member_id: "mber_1",
    payment_method_id: "payt_new",
    metadata: { elevate_user_id: userId, elevate_purpose: "card" },
    ...overrides,
  };
}

function fakeApi(
  current: WhopMembership,
  {
    receipts = [] as WhopReceipt[],
    cards = [] as WhopCard[],
    intents = [] as WhopSetupIntent[],
  } = {},
) {
  let live = current;
  const api = {
    accountId: "biz_test",
    environment: "sandbox" as const,
    retrieveMembership: vi.fn(async () => live),
    retrievePayment: vi.fn(async (id: string) => {
      const found = receipts.find((r) => r.id === id);
      if (!found) throw new Error(`no ${id}`);
      return { ...found, payment_method_id: null, refundable: false };
    }),
    cancelMembership: vi.fn(async () => {}),
    listMembershipPayments: vi.fn(async (id: string) =>
      receipts
        .filter((r) => r.membership_id === id)
        .map((r) => ({ ...r, payment_method_id: null, refundable: false })),
    ),
    refundPayment: vi.fn(async () => {}),
    cardFingerprints: vi.fn(async () => []),
    setMembershipPeriodEnd: vi.fn(async () => {}),
    setCancelAtPeriodEnd: vi.fn(async (_id: string, cancel: boolean) => {
      live = { ...live, cancel_at_period_end: cancel };
    }),
    listMemberPayments: vi.fn(async (memberId: string) =>
      receipts.filter((r) => r.member_id === memberId),
    ),
    retrieveReceipt: vi.fn(async (id: string) => {
      const found = receipts.find((r) => r.id === id);
      if (!found) throw new Error(`no ${id}`);
      return found;
    }),
    receiptPdfUrl: vi.fn(async (id: string) => `https://files.example.com/${id}.pdf`),
    retryPayment: vi.fn(async () => {}),
    listCards: vi.fn(async () => cards),
    createCardSetup: vi.fn(async () => ({ id: "ch_setup" })),
    retrieveSetupIntent: vi.fn(async (id: string) => {
      const found = intents.find((i) => i.id === id);
      if (!found) throw new Error(`no ${id}`);
      return found;
    }),
    recentSetupIntents: vi.fn(async () => intents),
    setMembershipCard: vi.fn(async () => {}),
    chargeSavedCard: vi.fn(async () => ({ id: "pay_change" })),
    paymentStatus: vi.fn(async (id: string): Promise<WhopPaymentStatus> => ({
      id,
      status: "succeeded",
      next_action: null,
      last_payment_error: null,
    })),
  } satisfies ManageApi;
  return api;
}

async function subscribed(overrides: Partial<WhopMembership> = {}, data = {}) {
  const user = await createUser();
  const api = fakeApi(membership(user.id, overrides), data);
  await syncWhopMembership("mem_a", api, START);
  await prisma.user.update({ where: { id: user.id }, data: { whopPaymentMethodId: "payt_old" } });
  return { user, api };
}

beforeEach(() => resetDatabase());
afterAll(() => prisma.$disconnect());

describe("cancelSubscription and resumeSubscription", () => {
  it("cancels at the end of the period and resumes, keeping the subscription in sync", async () => {
    const { user, api } = await subscribed();

    await cancelSubscription(user.id, api);
    expect(api.setCancelAtPeriodEnd).toHaveBeenCalledWith("mem_a", true);
    expect(
      await prisma.subscription.findUniqueOrThrow({ where: { userId: user.id } }),
    ).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: true });

    await resumeSubscription(user.id, api);
    expect(api.setCancelAtPeriodEnd).toHaveBeenLastCalledWith("mem_a", false);
    expect(
      await prisma.subscription.findUniqueOrThrow({ where: { userId: user.id } }),
    ).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: false });
  });

  it("does nothing when the subscription is already in the asked state", async () => {
    const { user, api } = await subscribed();

    await resumeSubscription(user.id, api);
    await cancelSubscription(user.id, api);
    await cancelSubscription(user.id, api);

    expect(api.setCancelAtPeriodEnd).toHaveBeenCalledTimes(1);
  });

  it("refuses without an open subscription", async () => {
    const user = await createUser();
    const api = fakeApi(membership(user.id));
    await expect(cancelSubscription(user.id, api)).rejects.toMatchObject({ status: 404 });

    const ended = await subscribed({ status: "expired" });
    await expect(resumeSubscription(ended.user.id, ended.api)).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe("cancelSubscriptionNow", () => {
  it("ends the subscription in Whop right away and drops a planned change", async () => {
    const { user, api } = await subscribed();
    await prisma.subscription.update({
      where: { userId: user.id },
      data: {
        pendingPlanId: "PRO",
        pendingInterval: "MONTH",
        pendingFrom: new Date(NOW.getTime() + DAY),
      },
    });
    api.cancelMembership.mockImplementation(async () => {
      api.retrieveMembership.mockResolvedValue(
        membership(user.id, { status: "canceled", canceled_at: NOW.toISOString() }),
      );
    });

    const subscription = await cancelSubscriptionNow(user.id, api, NOW);

    expect(api.cancelMembership).toHaveBeenCalledWith("mem_a");
    expect(subscription).toMatchObject({ status: "CANCELED", pendingPlanId: null });
  });

  it("refuses while a plan change is being paid and without an open subscription", async () => {
    const { user, api } = await subscribed();
    await prisma.subscription.update({
      where: { userId: user.id },
      data: { pendingPlanId: "PRO", pendingInterval: "MONTH", pendingFrom: START },
    });

    await expect(cancelSubscriptionNow(user.id, api, NOW)).rejects.toMatchObject({
      status: 422,
      details: { code: "CHANGE_STARTED" },
    });
    expect(api.cancelMembership).not.toHaveBeenCalled();

    const other = await createUser();
    await expect(
      cancelSubscriptionNow(other.id, fakeApi(membership(other.id))),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("keeps the cancellation when Whop can't be read right after it", async () => {
    const { user, api } = await subscribed();
    api.retrieveMembership.mockRejectedValue(new Error("Whop is down"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const subscription = await cancelSubscriptionNow(user.id, api, NOW);

    expect(api.cancelMembership).toHaveBeenCalledWith("mem_a");
    expect(subscription.status).toBe("ACTIVE");
    error.mockRestore();
  });
});

describe("refundBillingPayment", () => {
  const paid = (userId: string, overrides: Partial<WhopReceipt> = {}) =>
    receipt(userId, { refundable: true, refunded_amount: USD("0"), ...overrides });

  it("refunds what is left of a payment, or a part of it", async () => {
    const { user, api } = await subscribed(
      {},
      {
        receipts: [],
      },
    );
    api.retrieveReceipt.mockImplementation(async () =>
      paid(user.id, { refunded_amount: USD("10.00") }),
    );

    const part = await refundBillingPayment(user.id, "pay_1", 20.5, api, NOW);
    expect(part).toEqual({ amount: USD("20.50"), full: false, purpose: null });
    expect(api.refundPayment).toHaveBeenLastCalledWith("pay_1", {
      amount: 20.5,
      metadata: { elevate_user_id: user.id, elevate_purpose: "admin_refund" },
    });

    const rest = await refundBillingPayment(user.id, "pay_1", null, api, NOW);
    expect(rest).toEqual({ amount: USD("69.38"), full: true, purpose: null });
    expect(api.refundPayment).toHaveBeenLastCalledWith("pay_1", {
      amount: undefined,
      metadata: { elevate_user_id: user.id, elevate_purpose: "admin_refund" },
    });

    await refundBillingPayment(user.id, "pay_1", 69.38, api, NOW);
    expect(api.refundPayment).toHaveBeenLastCalledWith(
      "pay_1",
      expect.objectContaining({ amount: undefined }),
    );
  });

  it("refuses more than is left, an empty amount and payments that can't be refunded", async () => {
    const { user, api } = await subscribed();
    api.retrieveReceipt.mockImplementation(async (id: string) =>
      id === "pay_done"
        ? paid(user.id, { id, refundable: false })
        : paid(user.id, { id, refunded_amount: USD("79.00") }),
    );

    await expect(refundBillingPayment(user.id, "pay_1", 0.39, api)).rejects.toMatchObject({
      status: 400,
    });
    await expect(refundBillingPayment(user.id, "pay_1", 0, api)).rejects.toMatchObject({
      status: 400,
    });
    await expect(refundBillingPayment(user.id, "pay_done", null, api)).rejects.toMatchObject({
      status: 422,
      details: { code: "NOT_REFUNDABLE" },
    });
    expect(api.refundPayment).not.toHaveBeenCalled();
  });

  it("refuses payments of other accounts", async () => {
    const { user, api } = await subscribed();
    const other = await createUser();
    api.retrieveReceipt.mockImplementation(async () => paid(other.id));

    await expect(refundBillingPayment(user.id, "pay_1", null, api)).rejects.toMatchObject({
      status: 404,
    });
    expect(api.refundPayment).not.toHaveBeenCalled();
  });

  it("names the usage reset it refunds", async () => {
    const { user, api } = await subscribed();
    api.retrieveReceipt.mockImplementation(async () =>
      paid(user.id, {
        membership_id: null,
        metadata: { elevate_user_id: user.id, elevate_purpose: "usage_reset" },
        total: USD("25.00"),
      }),
    );

    expect(await refundBillingPayment(user.id, "pay_1", null, api)).toEqual({
      amount: USD("25.00"),
      full: true,
      purpose: "usage_reset",
    });
  });
});

describe("listBillingPayments", () => {
  it("lists the account's payments newest first, with the charged currency", async () => {
    const user = await createUser();
    const later = new Date(START.getTime() + 30 * DAY).toISOString();
    const receipts = [
      receipt(user.id, {
        id: "pay_trial",
        total: USD("0.00"),
        presentment_total: { currency: "huf", amount: "0.00" },
      }),
      receipt(user.id, { id: "pay_renew", paid_at: later, created_at: later }),
      receipt(user.id, {
        id: "pay_failed",
        status: "open",
        substatus: "failed",
        paid_at: null,
        created_at: new Date(START.getTime() + DAY).toISOString(),
      }),
    ];
    const api = fakeApi(membership(user.id), { receipts });
    await syncWhopMembership("mem_a", api, START);

    const payments = await listBillingPayments(user.id, api);

    expect(api.listMemberPayments).toHaveBeenCalledWith("mber_1");
    expect(payments.map((p) => [p.id, p.status, p.receipt, p.trialStart])).toEqual([
      ["pay_renew", "PAID", true, false],
      ["pay_failed", "FAILED", false, false],
      ["pay_trial", "PAID", true, true],
    ]);
    expect(payments.map((p) => p.retryable)).toEqual([false, false, false]);
    expect(payments[0]).toMatchObject({
      amount: USD("79.38"),
      charged: { currency: "huf", amount: "27537.78" },
      card: "Visa •••• 4242",
    });
    expect(payments[2].charged).toBeNull();
  });

  it("leaves out payments of other accounts that share the Whop buyer", async () => {
    const user = await createUser();
    const receipts = [
      receipt(user.id),
      receipt("someone-else", { id: "pay_other", membership_id: "mem_b" }),
      receipt(user.id, { id: "pay_no_meta", metadata: {} }),
      receipt(user.id, { id: "pay_no_meta_other", metadata: {}, membership_id: "mem_b" }),
    ];
    const api = fakeApi(membership(user.id), { receipts });
    await syncWhopMembership("mem_a", api, START);

    const ids = (await listBillingPayments(user.id, api)).map((p) => p.id).sort();

    expect(ids).toEqual(["pay_1", "pay_no_meta"]);
  });

  it("is empty before the account has a Whop buyer", async () => {
    const user = await createUser();
    const api = fakeApi(membership(user.id), { receipts: [receipt(user.id)] });

    expect(await listBillingPayments(user.id, api)).toEqual([]);
    expect(api.listMemberPayments).not.toHaveBeenCalled();
  });
});

describe("receiptUrl", () => {
  it("returns the receipt PDF of the account's own paid payment", async () => {
    const user = await createUser();
    const api = fakeApi(membership(user.id), { receipts: [receipt(user.id)] });
    await syncWhopMembership("mem_a", api, START);

    expect(await receiptUrl(user.id, "pay_1", api)).toBe("https://files.example.com/pay_1.pdf");
  });

  it("hides other accounts' payments and refuses payments without a receipt", async () => {
    const user = await createUser();
    const receipts = [
      receipt("someone-else", { id: "pay_other" }),
      receipt(user.id, { id: "pay_failed", status: "open", substatus: "failed" }),
    ];
    const api = fakeApi(membership(user.id), { receipts });
    await syncWhopMembership("mem_a", api, START);

    await expect(receiptUrl(user.id, "pay_other", api)).rejects.toMatchObject({ status: 404 });
    await expect(receiptUrl(user.id, "pay_missing", api)).rejects.toMatchObject({ status: 404 });
    await expect(receiptUrl(user.id, "pay_failed", api)).rejects.toMatchObject({ status: 422 });
    expect(api.receiptPdfUrl).not.toHaveBeenCalled();
  });
});

describe("currentCard", () => {
  it("shows the subscription's card, or the newest card when it is unknown", async () => {
    const cards = [
      card("payt_old", "4242", "2026-11-19T10:00:00Z"),
      card("payt_newer", "5181", "2026-11-21T10:00:00Z"),
    ];
    const { user, api } = await subscribed({}, { cards });

    expect(await currentCard(user.id, api)).toEqual({
      brand: "visa",
      last4: "4242",
      expMonth: 12,
      expYear: 2030,
      expired: false,
    });

    await prisma.user.update({ where: { id: user.id }, data: { whopPaymentMethodId: null } });
    expect((await currentCard(user.id, api))?.last4).toBe("5181");
  });
});

describe("startCardChange", () => {
  it("opens a setup checkout tagged with the account", async () => {
    const { user, api } = await subscribed();

    expect(await startCardChange(user.id, api)).toEqual({
      checkoutId: "ch_setup",
      environment: "sandbox",
      returnUrl: "https://app.example.com/billing?card=done",
    });
    expect(api.createCardSetup).toHaveBeenCalledWith({
      account_id: "biz_test",
      mode: "setup",
      currency: "usd",
      metadata: { elevate_user_id: user.id, elevate_purpose: "card" },
      redirect_url: "https://app.example.com/billing?card=done",
    });
  });

  it("refuses without an open subscription", async () => {
    const { user, api } = await subscribed({ status: "canceled" });
    await expect(startCardChange(user.id, api)).rejects.toMatchObject({ status: 404 });
  });
});

describe("finishCardChange", () => {
  it("puts the saved card on the subscription", async () => {
    const user = await createUser();
    const api = fakeApi(membership(user.id), { intents: [setupIntent(user.id)] });
    await syncWhopMembership("mem_a", api, START);

    expect(await finishCardChange(user.id, "sint_1", api, NOW)).toEqual({
      status: "saved",
      retried: false,
    });
    expect(api.setMembershipCard).toHaveBeenCalledWith("mem_a", "payt_new");
    expect(api.retryPayment).not.toHaveBeenCalled();
    expect(
      await prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { whopPaymentMethodId: true },
      }),
    ).toEqual({ whopPaymentMethodId: "payt_new" });
  });

  it("retries the failed payment of an overdue subscription on the new card", async () => {
    const user = await createUser();
    const receipts = [
      receipt(user.id, { id: "pay_ok" }),
      receipt(user.id, { id: "pay_due", status: "open", substatus: "past_due", retryable: true }),
    ];
    const api = fakeApi(membership(user.id, { status: "past_due" }), {
      receipts,
      intents: [setupIntent(user.id)],
    });
    await syncWhopMembership("mem_a", api, START);

    expect(await finishCardChange(user.id, "sint_1", api, NOW)).toEqual({
      status: "saved",
      retried: true,
    });
    expect(api.retryPayment).toHaveBeenCalledWith("pay_due");
  });

  it("keeps the new card when the bank declines the retried payment", async () => {
    const user = await createUser();
    const receipts = [
      receipt(user.id, { id: "pay_due", status: "open", substatus: "past_due", retryable: true }),
    ];
    const api = fakeApi(membership(user.id, { status: "past_due" }), {
      receipts,
      intents: [setupIntent(user.id)],
    });
    await syncWhopMembership("mem_a", api, START);
    api.retryPayment.mockRejectedValueOnce(
      new WhopError({ statusCode: 400, body: { error: { message: "Declined." } } }),
    );

    expect(await finishCardChange(user.id, "sint_1", api, NOW)).toEqual({
      status: "saved",
      retried: true,
    });
    expect(api.setMembershipCard).toHaveBeenCalledWith("mem_a", "payt_new");
  });

  it("finds the latest setup of the account after a redirect", async () => {
    const user = await createUser();
    const intents = [
      setupIntent("someone-else", { id: "sint_other", payment_method_id: "payt_other" }),
      setupIntent(user.id, {
        id: "sint_old",
        payment_method_id: "payt_stale",
        created_at: new Date(NOW.getTime() - 2 * 60 * 60 * 1000).toISOString(),
      }),
      setupIntent(user.id, { created_at: new Date(NOW.getTime() - 60_000).toISOString() }),
    ];
    const api = fakeApi(membership(user.id), { intents });
    await syncWhopMembership("mem_a", api, START);

    await finishCardChange(user.id, null, api, NOW);

    expect(api.setMembershipCard).toHaveBeenCalledWith("mem_a", "payt_new");
  });

  it("waits while the bank still confirms the card", async () => {
    const user = await createUser();
    const api = fakeApi(membership(user.id), {
      intents: [setupIntent(user.id, { status: "requires_action", payment_method_id: null })],
    });
    await syncWhopMembership("mem_a", api, START);

    expect(await finishCardChange(user.id, "sint_1", api, NOW)).toEqual({ status: "pending" });
    expect(api.setMembershipCard).not.toHaveBeenCalled();
  });

  it("refuses setups of other accounts and setups that did not save a card", async () => {
    const user = await createUser();
    const intents = [
      setupIntent("someone-else", { id: "sint_other" }),
      setupIntent(user.id, { id: "sint_canceled", status: "canceled", payment_method_id: null }),
    ];
    const api = fakeApi(membership(user.id), { intents });
    await syncWhopMembership("mem_a", api, START);

    await expect(finishCardChange(user.id, "sint_other", api, NOW)).rejects.toMatchObject({
      status: 404,
    });
    await expect(finishCardChange(user.id, "sint_canceled", api, NOW)).rejects.toMatchObject({
      status: 422,
    });
    await expect(
      finishCardChange(user.id, null, fakeApi(membership(user.id)), NOW),
    ).rejects.toMatchObject({ status: 404 });
    expect(api.setMembershipCard).not.toHaveBeenCalled();
  });
});

describe("payFailedPayment", () => {
  async function overdue(due: Partial<WhopReceipt> = {}) {
    const user = await createUser();
    const receipts = [
      receipt(user.id, { id: "pay_ok" }),
      receipt(user.id, {
        id: "pay_due",
        status: "open",
        substatus: "past_due",
        paid_at: null,
        retryable: true,
        ...due,
      }),
    ];
    const api = fakeApi(membership(user.id, { status: "past_due" }), { receipts });
    await syncWhopMembership("mem_a", api, START);
    return { user, api };
  }

  it("charges the failed payment again on the same card", async () => {
    const { user, api } = await overdue();

    expect(await payFailedPayment(user.id, api, NOW)).toEqual({ status: "paid" });
    expect(api.retryPayment).toHaveBeenCalledWith("pay_due");
    expect(api.paymentStatus).toHaveBeenCalledWith("pay_due");
    expect(api.retrieveMembership).toHaveBeenCalledTimes(2);
  });

  it("says why the bank refused it", async () => {
    const { user, api } = await overdue();
    api.paymentStatus.mockResolvedValueOnce({
      id: "pay_due",
      status: "canceled",
      next_action: null,
      last_payment_error: { message: "insufficient_funds" },
    });

    expect(await payFailedPayment(user.id, api, NOW)).toEqual({
      status: "failed",
      message: "insufficient_funds",
    });
  });

  it("shows the bank's refusal when Whop declines the payment", async () => {
    const { user, api } = await overdue();
    api.retryPayment.mockRejectedValueOnce(
      new WhopError({
        statusCode: 400,
        body: { error: { type: "bad_request", message: "Try a different payment method." } },
      }),
    );

    expect(await payFailedPayment(user.id, api, NOW)).toEqual({
      status: "failed",
      message: "Try a different payment method.",
    });
    expect(api.paymentStatus).not.toHaveBeenCalled();
  });

  it("refuses a payment Whop won't try again", async () => {
    const { user, api } = await overdue({ retryable: false });

    await expect(payFailedPayment(user.id, api, NOW)).rejects.toMatchObject({
      status: 422,
      details: { code: "PAYMENT_NOT_RETRYABLE" },
    });
    expect(api.retryPayment).not.toHaveBeenCalled();
  });

  it("refuses when Whop says the payment was already tried again", async () => {
    const { user, api } = await overdue();
    api.retryPayment.mockRejectedValueOnce(new WhopError({ statusCode: 409 }));

    await expect(payFailedPayment(user.id, api, NOW)).rejects.toMatchObject({
      details: { code: "PAYMENT_NOT_RETRYABLE" },
    });
  });

  it("has nothing to pay while the subscription is paid up", async () => {
    const { user, api } = await subscribed();

    await expect(payFailedPayment(user.id, api, NOW)).rejects.toMatchObject({ status: 404 });
    expect(api.retryPayment).not.toHaveBeenCalled();
  });

  it("marks only the subscription's failed payment as one to pay now", async () => {
    const user = await createUser();
    const receipts = [
      receipt(user.id, { id: "pay_ok" }),
      receipt(user.id, {
        id: "pay_due",
        status: "open",
        substatus: "past_due",
        created_at: new Date(START.getTime() + DAY).toISOString(),
        retryable: true,
      }),
      receipt(user.id, {
        id: "pay_reset",
        status: "open",
        substatus: "failed",
        membership_id: "mem_reset",
        created_at: new Date(START.getTime() + 2 * DAY).toISOString(),
        retryable: true,
      }),
    ];
    const api = fakeApi(membership(user.id, { status: "past_due" }), { receipts });
    await syncWhopMembership("mem_a", api, START);

    const payments = await listBillingPayments(user.id, api);

    expect(Object.fromEntries(payments.map((p) => [p.id, p.retryable]))).toEqual({
      pay_ok: false,
      pay_due: true,
      pay_reset: false,
    });
  });
});
