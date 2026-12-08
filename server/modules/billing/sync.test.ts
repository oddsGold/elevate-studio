import { WhopError } from "@whop/sdk";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { createUser, resetDatabase } from "@/test/db";
import {
  syncWhopMembership,
  syncWhopPayment,
  type SyncApi,
  type WhopMembership,
  type WhopPayment,
} from "./sync";

vi.mock("@/server/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("@/server/env")>();
  const overrides: Record<string, unknown> = {
    WHOP_PLAN_PLUS_MONTH: "plan_plus_m",
    WHOP_PLAN_PRO_YEAR: "plan_pro_y",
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
const START = new Date("2026-11-20T10:00:00Z");
const NOW = new Date("2026-11-20T10:05:00Z");

function membership(overrides: Partial<WhopMembership> = {}): WhopMembership {
  return {
    id: "mem_a",
    status: "trialing",
    variant_id: "plan_pro_y",
    member_id: "mber_1",
    user_id: "user_1",
    metadata: {},
    cancel_at_period_end: false,
    current_period_start: START.toISOString(),
    current_period_end: new Date(START.getTime() + 7 * DAY).toISOString(),
    canceled_at: null,
    created_at: START.toISOString(),
    ...overrides,
  };
}

function fakeApi(
  memberships: WhopMembership[],
  payments: WhopPayment[] = [],
  cards: Record<string, string[]> = {},
) {
  const byId = new Map(memberships.map((m) => [m.id, m]));
  const api = {
    cardFingerprints: vi.fn(async (m: WhopMembership) => cards[m.id] ?? []),
    retrieveMembership: vi.fn(async (id: string) => {
      const found = byId.get(id);
      if (!found) throw new Error(`no ${id}`);
      return found;
    }),
    retrievePayment: vi.fn(async (id: string) => {
      const found = payments.find((p) => p.id === id);
      if (!found) throw new Error(`no ${id}`);
      return found;
    }),
    cancelMembership: vi.fn(async () => {}),
    listMembershipPayments: vi.fn(async (id: string) =>
      payments.filter((p) => p.membership_id === id),
    ),
    refundPayment: vi.fn(async () => {}),
    setMembershipPeriodEnd: vi.fn(async () => {}),
  } satisfies SyncApi;
  return { api, set: (m: WhopMembership) => byId.set(m.id, m) };
}

function payment(overrides: Partial<WhopPayment> = {}): WhopPayment {
  return {
    id: "pay_1",
    status: "paid",
    membership_id: "mem_a",
    payment_method_id: "payt_1",
    metadata: null,
    refundable: true,
    total: { amount: "0.00" },
    ...overrides,
  };
}

beforeEach(() => resetDatabase());
afterAll(() => prisma.$disconnect());

describe("syncWhopMembership", () => {
  it("creates the subscription of a trial and remembers the trial and the Whop ids", async () => {
    const user = await createUser();
    const { api } = fakeApi([membership({ metadata: { elevate_user_id: user.id } })]);

    const result = await syncWhopMembership("mem_a", api, NOW);

    expect(result).toMatchObject({ outcome: "synced", userId: user.id });
    const subscription = await prisma.subscription.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(subscription).toMatchObject({
      provider: "WHOP",
      providerSubscriptionId: "mem_a",
      planId: "PRO",
      interval: "YEAR",
      status: "TRIALING",
      currentPeriodStart: START,
      currentPeriodEnd: new Date(START.getTime() + 7 * DAY),
      trialStart: START,
      trialEnd: new Date(START.getTime() + 7 * DAY),
      weekAnchorAt: START,
      cancelAtPeriodEnd: false,
      pastDueSince: null,
      endedAt: null,
      filesDeleteAt: null,
    });
    expect(await prisma.trialClaim.findUnique({ where: { userId: user.id } })).toMatchObject({
      providerSubscriptionId: "mem_a",
    });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
      whopMemberId: "mber_1",
      whopUserId: "user_1",
    });
  });

  it("follows the trial into a paid period without moving the week or losing the trial", async () => {
    const user = await createUser();
    const { api, set } = fakeApi([membership({ metadata: { elevate_user_id: user.id } })]);
    await syncWhopMembership("mem_a", api, NOW);

    const paidFrom = new Date(START.getTime() + 7 * DAY);
    set(
      membership({
        status: "active",
        metadata: { elevate_user_id: user.id },
        current_period_start: paidFrom.toISOString(),
        current_period_end: new Date(paidFrom.getTime() + 365 * DAY).toISOString(),
      }),
    );
    await syncWhopMembership("mem_a", api, paidFrom);

    expect(
      await prisma.subscription.findUniqueOrThrow({ where: { userId: user.id } }),
    ).toMatchObject({
      status: "ACTIVE",
      currentPeriodStart: paidFrom,
      weekAnchorAt: START,
      trialStart: START,
      trialEnd: new Date(START.getTime() + 7 * DAY),
    });
  });

  it("keeps the end of the trial when Whop still says trialing for the next period", async () => {
    const user = await createUser();
    const { api, set } = fakeApi([membership({ metadata: { elevate_user_id: user.id } })]);
    await syncWhopMembership("mem_a", api, NOW);

    const trialEnd = new Date(START.getTime() + 7 * DAY);
    const next = {
      metadata: { elevate_user_id: user.id },
      current_period_start: trialEnd.toISOString(),
      current_period_end: new Date(trialEnd.getTime() + 365 * DAY).toISOString(),
    };
    set(membership(next));
    await syncWhopMembership("mem_a", api, trialEnd);
    set(membership({ ...next, status: "past_due" }));
    await syncWhopMembership("mem_a", api, trialEnd);

    expect(
      await prisma.subscription.findUniqueOrThrow({ where: { userId: user.id } }),
    ).toMatchObject({ status: "PAST_DUE", trialStart: START, trialEnd });
  });

  it("keeps a canceling subscription open until the period ends", async () => {
    const user = await createUser();
    const { api } = fakeApi([
      membership({
        status: "canceling",
        variant_id: "plan_pro_y_paid",
        metadata: { elevate_user_id: user.id },
      }),
    ]);

    await syncWhopMembership("mem_a", api, NOW);

    expect(
      await prisma.subscription.findUniqueOrThrow({ where: { userId: user.id } }),
    ).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: true });
    expect(await prisma.trialClaim.findUnique({ where: { userId: user.id } })).toBeNull();
  });

  it("keeps the day a payment first failed and clears it once paid", async () => {
    const user = await createUser();
    const pastDue = membership({
      status: "past_due",
      variant_id: "plan_pro_y_paid",
      metadata: { elevate_user_id: user.id },
    });
    const { api, set } = fakeApi([pastDue]);

    await syncWhopMembership("mem_a", api, NOW);
    await syncWhopMembership("mem_a", api, new Date(NOW.getTime() + DAY));
    expect(
      (await prisma.subscription.findUniqueOrThrow({ where: { userId: user.id } })).pastDueSince,
    ).toEqual(NOW);

    set({ ...pastDue, status: "active" });
    await syncWhopMembership("mem_a", api, new Date(NOW.getTime() + 2 * DAY));
    expect(
      await prisma.subscription.findUniqueOrThrow({ where: { userId: user.id } }),
    ).toMatchObject({ status: "ACTIVE", pastDueSince: null });
  });

  it("ends the subscription and schedules the files for deletion a week later", async () => {
    const user = await createUser();
    const canceledAt = new Date("2026-11-22T08:00:00Z");
    const { api } = fakeApi([
      membership({
        status: "canceled",
        canceled_at: canceledAt.toISOString(),
        metadata: { elevate_user_id: user.id },
      }),
    ]);

    await syncWhopMembership("mem_a", api, NOW);

    expect(
      await prisma.subscription.findUniqueOrThrow({ where: { userId: user.id } }),
    ).toMatchObject({
      status: "CANCELED",
      endedAt: canceledAt,
      filesDeleteAt: new Date(canceledAt.getTime() + 7 * DAY),
    });
  });

  it("finds the account by the Whop member when the metadata is missing", async () => {
    const user = await createUser();
    await prisma.user.update({ where: { id: user.id }, data: { whopMemberId: "mber_1" } });
    const { api } = fakeApi([membership({ status: "active", variant_id: "plan_pro_y_paid" })]);

    expect(await syncWhopMembership("mem_a", api, NOW)).toMatchObject({
      outcome: "synced",
      userId: user.id,
    });
  });

  it("does not hand a subscription of an unknown account to the same Whop buyer", async () => {
    const user = await createUser();
    const meta = { elevate_user_id: user.id };
    const { api } = fakeApi([
      membership({ metadata: meta }),
      membership({ id: "mem_elsewhere", metadata: { elevate_user_id: "from-another-database" } }),
    ]);
    await syncWhopMembership("mem_a", api, NOW);

    expect(await syncWhopMembership("mem_elsewhere", api, NOW)).toEqual({
      outcome: "ignored",
      reason: "unknown user",
    });
    expect(api.cancelMembership).not.toHaveBeenCalled();
  });

  it("ignores drafts, other products and unknown accounts", async () => {
    const user = await createUser();
    const { api } = fakeApi([
      membership({ id: "mem_draft", status: "drafted", metadata: { elevate_user_id: user.id } }),
      membership({
        id: "mem_other",
        variant_id: "plan_other",
        metadata: { elevate_user_id: user.id },
      }),
      membership({
        id: "mem_nobody",
        member_id: "mber_2",
        metadata: { elevate_user_id: "nobody" },
      }),
    ]);

    expect(await syncWhopMembership("mem_draft", api, NOW)).toEqual({
      outcome: "ignored",
      reason: "drafted",
    });
    expect(await syncWhopMembership("mem_other", api, NOW)).toEqual({
      outcome: "ignored",
      reason: "unknown plan",
    });
    expect(await syncWhopMembership("mem_nobody", api, NOW)).toEqual({
      outcome: "ignored",
      reason: "unknown user",
    });
    expect(await prisma.subscription.count()).toBe(0);
  });

  it("cancels a second open subscription and refunds what it charged", async () => {
    const user = await createUser();
    const meta = { elevate_user_id: user.id };
    const { api } = fakeApi(
      [
        membership({ metadata: meta }),
        membership({ id: "mem_b", status: "active", variant_id: "plan_plus_m", metadata: meta }),
      ],
      [
        payment({ id: "pay_b1", membership_id: "mem_b", total: { amount: "62.50" } }),
        payment({ id: "pay_b0", membership_id: "mem_b", total: { amount: "0.00" } }),
        payment({
          id: "pay_b2",
          membership_id: "mem_b",
          status: "open",
          total: { amount: "62.50" },
        }),
      ],
    );
    await syncWhopMembership("mem_a", api, NOW);

    const result = await syncWhopMembership("mem_b", api, NOW);

    expect(result).toEqual({ outcome: "duplicate", userId: user.id, membershipId: "mem_b" });
    expect(api.cancelMembership).toHaveBeenCalledWith("mem_b");
    expect(api.refundPayment).toHaveBeenCalledTimes(1);
    expect(api.refundPayment).toHaveBeenCalledWith("pay_b1");
    expect(
      await prisma.subscription.findUniqueOrThrow({ where: { userId: user.id } }),
    ).toMatchObject({ providerSubscriptionId: "mem_a", planId: "PRO" });
  });

  it("treats a plan change marked for another account as a second subscription", async () => {
    const user = await createUser();
    const other = await createUser();
    const meta = { elevate_user_id: user.id };
    const { api } = fakeApi(
      [
        membership({ metadata: meta }),
        membership({ id: "mem_b", status: "active", variant_id: "plan_plus_m", metadata: meta }),
      ],
      [
        payment({
          id: "pay_b1",
          membership_id: "mem_b",
          total: { amount: "62.50" },
          metadata: { elevate_user_id: other.id, elevate_purpose: "plan_change" },
        }),
      ],
    );
    await syncWhopMembership("mem_a", api, NOW);

    const result = await syncWhopMembership("mem_b", api, NOW);

    expect(result).toEqual({ outcome: "duplicate", userId: user.id, membershipId: "mem_b" });
    expect(api.refundPayment).toHaveBeenCalledWith("pay_b1");
    expect(api.cancelMembership).not.toHaveBeenCalledWith("mem_a");
  });

  it("ignores the end of a second subscription while the first is open", async () => {
    const user = await createUser();
    const meta = { elevate_user_id: user.id };
    const { api } = fakeApi([
      membership({ metadata: meta }),
      membership({ id: "mem_b", status: "canceled", metadata: meta }),
    ]);
    await syncWhopMembership("mem_a", api, NOW);

    expect(await syncWhopMembership("mem_b", api, NOW)).toMatchObject({ outcome: "ignored" });
    expect(api.cancelMembership).not.toHaveBeenCalled();
    expect(
      (await prisma.subscription.findUniqueOrThrow({ where: { userId: user.id } })).status,
    ).toBe("TRIALING");
  });

  it("takes a new subscription after the old one ended and starts a new week from it", async () => {
    const user = await createUser();
    const meta = { elevate_user_id: user.id };
    const later = new Date("2026-12-10T09:00:00Z");
    const { api } = fakeApi([
      membership({ status: "expired", metadata: meta }),
      membership({
        id: "mem_b",
        status: "active",
        variant_id: "plan_plus_m",
        metadata: meta,
        current_period_start: later.toISOString(),
        current_period_end: new Date(later.getTime() + 30 * DAY).toISOString(),
      }),
    ]);
    await syncWhopMembership("mem_a", api, NOW);
    await prisma.subscription.update({
      where: { userId: user.id },
      data: { pendingPlanId: "MAX", pendingInterval: "YEAR", pendingFrom: later },
    });

    await syncWhopMembership("mem_b", api, later);

    expect(
      await prisma.subscription.findUniqueOrThrow({ where: { userId: user.id } }),
    ).toMatchObject({
      providerSubscriptionId: "mem_b",
      planId: "PLUS",
      interval: "MONTH",
      status: "ACTIVE",
      weekAnchorAt: later,
      endedAt: null,
      filesDeleteAt: null,
      pendingPlanId: null,
      pendingInterval: null,
      pendingFrom: null,
    });
  });

  it("does not take Whop ids that already belong to another account", async () => {
    const other = await createUser();
    await prisma.user.update({ where: { id: other.id }, data: { whopMemberId: "mber_1" } });
    const user = await createUser();
    const { api } = fakeApi([membership({ metadata: { elevate_user_id: user.id } })]);

    await syncWhopMembership("mem_a", api, NOW);

    expect(await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
      whopMemberId: null,
      whopUserId: "user_1",
    });
  });
});

describe("one free trial per buyer", () => {
  async function claimedBy(data: {
    whopMemberId?: string;
    cardFingerprint?: string;
    deniedAt?: Date;
  }) {
    const other = await createUser();
    await prisma.trialClaim.create({
      data: { userId: other.id, provider: "WHOP", providerSubscriptionId: "mem_other", ...data },
    });
    return other;
  }

  it("records the Whop buyer and the card of an accepted trial", async () => {
    const user = await createUser();
    const { api } = fakeApi([membership({ metadata: { elevate_user_id: user.id } })], [], {
      mem_a: ["fp_card"],
    });

    await syncWhopMembership("mem_a", api, NOW);

    expect(await prisma.trialClaim.findUniqueOrThrow({ where: { userId: user.id } })).toMatchObject(
      { whopMemberId: "mber_1", cardFingerprint: "fp_card", deniedAt: null },
    );
  });

  it("fills in the card once Whop knows it", async () => {
    const user = await createUser();
    const cards: Record<string, string[]> = {};
    const { api } = fakeApi([membership({ metadata: { elevate_user_id: user.id } })], [], cards);
    await syncWhopMembership("mem_a", api, NOW);

    cards.mem_a = ["fp_late"];
    await syncWhopMembership("mem_a", api, NOW);

    expect(
      (await prisma.trialClaim.findUniqueOrThrow({ where: { userId: user.id } })).cardFingerprint,
    ).toBe("fp_late");
  });

  it.each([
    ["the same Whop buyer", { whopMemberId: "mber_1" }, "mber_1", []],
    ["the same card", { cardFingerprint: "fp_card" }, "mber_new", ["fp_card"]],
  ])(
    "cancels a trial that %s already used on another account",
    async (_name, claim, memberId, fingerprints) => {
      await claimedBy(claim);
      const user = await createUser();
      const { api } = fakeApi(
        [membership({ member_id: memberId, metadata: { elevate_user_id: user.id } })],
        [],
        { mem_a: fingerprints },
      );

      const result = await syncWhopMembership("mem_a", api, NOW);

      expect(result).toEqual({ outcome: "trial refused", userId: user.id, membershipId: "mem_a" });
      expect(api.cancelMembership).toHaveBeenCalledWith("mem_a");
      expect(await prisma.subscription.findUnique({ where: { userId: user.id } })).toBeNull();
      expect(
        await prisma.trialClaim.findUniqueOrThrow({ where: { userId: user.id } }),
      ).toMatchObject({ providerSubscriptionId: "mem_a", deniedAt: NOW });
    },
  );

  it("keeps ignoring a refused trial when Whop reports it ended", async () => {
    await claimedBy({ cardFingerprint: "fp_card" });
    const user = await createUser();
    const meta = { elevate_user_id: user.id };
    const { api, set } = fakeApi([membership({ member_id: "mber_new", metadata: meta })], [], {
      mem_a: ["fp_card"],
    });
    await syncWhopMembership("mem_a", api, NOW);

    set(membership({ member_id: "mber_new", status: "canceled", metadata: meta }));
    expect(await syncWhopMembership("mem_a", api, NOW)).toEqual({
      outcome: "ignored",
      reason: "trial refused",
    });
    expect(api.cancelMembership).toHaveBeenCalledTimes(1);
    expect(await prisma.subscription.findUnique({ where: { userId: user.id } })).toBeNull();
  });

  it("cancels a refused trial again if the first cancel did not go through", async () => {
    await claimedBy({ cardFingerprint: "fp_card" });
    const user = await createUser();
    const { api } = fakeApi(
      [membership({ member_id: "mber_new", metadata: { elevate_user_id: user.id } })],
      [],
      { mem_a: ["fp_card"] },
    );
    api.cancelMembership.mockRejectedValueOnce(new Error("Whop is down"));

    await expect(syncWhopMembership("mem_a", api, NOW)).rejects.toThrow("Whop is down");
    expect(await syncWhopMembership("mem_a", api, NOW)).toEqual({
      outcome: "ignored",
      reason: "trial refused",
    });
    expect(api.cancelMembership).toHaveBeenCalledTimes(2);
  });

  it("does not count a trial that was refused on another account", async () => {
    await claimedBy({ cardFingerprint: "fp_card", deniedAt: NOW });
    const user = await createUser();
    const { api } = fakeApi(
      [membership({ member_id: "mber_new", metadata: { elevate_user_id: user.id } })],
      [],
      { mem_a: ["fp_card"] },
    );

    expect(await syncWhopMembership("mem_a", api, NOW)).toMatchObject({ outcome: "synced" });
    expect(api.cancelMembership).not.toHaveBeenCalled();
  });

  it("lets a trial switch plans with a card another account used for its trial", async () => {
    const user = await createUser();
    const meta = { elevate_user_id: user.id };
    const trialEnd = new Date(START.getTime() + 7 * DAY);
    const { api } = fakeApi(
      [
        membership({ metadata: meta }),
        membership({
          id: "mem_b",
          variant_id: "plan_plus_m",
          metadata: meta,
          current_period_start: NOW.toISOString(),
          current_period_end: new Date(NOW.getTime() + 7 * DAY).toISOString(),
        }),
      ],
      [
        payment({
          id: "pay_b",
          membership_id: "mem_b",
          metadata: { elevate_user_id: user.id, elevate_purpose: "plan_change" },
        }),
      ],
      { mem_a: ["fp_card"], mem_b: ["fp_card"] },
    );
    await syncWhopMembership("mem_a", api, NOW);
    await claimedBy({ cardFingerprint: "fp_card" });

    const result = await syncWhopMembership("mem_b", api, NOW);

    expect(result).toMatchObject({ outcome: "synced", userId: user.id });
    expect(
      await prisma.subscription.findUniqueOrThrow({ where: { userId: user.id } }),
    ).toMatchObject({
      providerSubscriptionId: "mem_b",
      planId: "PLUS",
      status: "TRIALING",
      trialEnd,
    });
    expect(api.cancelMembership).toHaveBeenCalledWith("mem_a");
    expect(api.cancelMembership).not.toHaveBeenCalledWith("mem_b");
    expect(api.setMembershipPeriodEnd).toHaveBeenCalledWith("mem_b", trialEnd);
    expect(
      (await prisma.trialClaim.findUniqueOrThrow({ where: { userId: user.id } })).deniedAt,
    ).toBeNull();
  });

  it("does not check paid plans or a trial it already accepted", async () => {
    await claimedBy({ cardFingerprint: "fp_card", whopMemberId: "mber_1" });
    const user = await createUser();
    const meta = { elevate_user_id: user.id };
    const { api } = fakeApi(
      [membership({ status: "active", variant_id: "plan_pro_y_paid", metadata: meta })],
      [],
      { mem_a: ["fp_card"] },
    );

    expect(await syncWhopMembership("mem_a", api, NOW)).toMatchObject({ outcome: "synced" });
    expect(api.cardFingerprints).not.toHaveBeenCalled();
    expect(api.cancelMembership).not.toHaveBeenCalled();
  });
});

describe("syncWhopPayment", () => {
  it("syncs the subscription of a payment and keeps the card it was paid with", async () => {
    const user = await createUser();
    const { api } = fakeApi(
      [membership({ status: "active", metadata: { elevate_user_id: user.id } })],
      [payment({ total: { amount: "1250.00" } })],
    );

    await syncWhopPayment("pay_1", api, NOW);

    expect(await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
      whopPaymentMethodId: "payt_1",
    });
    expect(
      (await prisma.subscription.findUniqueOrThrow({ where: { userId: user.id } })).status,
    ).toBe("ACTIVE");
  });

  it("does not keep the card of a failed payment", async () => {
    const user = await createUser();
    const { api } = fakeApi(
      [membership({ status: "past_due", metadata: { elevate_user_id: user.id } })],
      [payment({ status: "open", payment_method_id: "payt_bad" })],
    );

    await syncWhopPayment("pay_1", api, NOW);

    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).whopPaymentMethodId,
    ).toBeNull();
  });

  it("skips a declined payment whose membership Whop never created", async () => {
    const user = await createUser();
    const { api } = fakeApi([], [payment({ status: "failed", membership_id: "mem_gone" })]);
    api.retrieveMembership.mockRejectedValueOnce(new WhopError({ statusCode: 404 }));

    expect(await syncWhopPayment("pay_1", api, NOW)).toEqual({
      outcome: "ignored",
      reason: "no membership",
    });
    expect(await prisma.subscription.findUnique({ where: { userId: user.id } })).toBeNull();
  });

  it("asks Whop to retry a paid payment whose membership is not there yet", async () => {
    const { api } = fakeApi([], [payment({ membership_id: "mem_soon" })]);
    api.retrieveMembership.mockRejectedValueOnce(new WhopError({ statusCode: 404 }));

    await expect(syncWhopPayment("pay_1", api, NOW)).rejects.toBeInstanceOf(WhopError);
  });
});
