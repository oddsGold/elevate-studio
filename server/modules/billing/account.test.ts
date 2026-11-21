import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { createUser, resetDatabase } from "@/test/db";
import {
  getBillingAccount,
  manageBillingUrl,
  mustChoosePlan,
  startCheckout,
  type BillingApi,
} from "./account";

const overrides = vi.hoisted((): Record<string, unknown> => ({
  BILLING_ENABLED: true,
  BETTER_AUTH_URL: "https://app.example.com",
  WHOP_PLAN_PRO_YEAR: "plan_pro_y",
  WHOP_PLAN_PRO_YEAR_NO_TRIAL: "plan_pro_y_paid",
}));

vi.mock("@/server/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("@/server/env")>();
  return {
    env: new Proxy(env, {
      get: (target, key) =>
        typeof key === "string" && key in overrides ? overrides[key] : Reflect.get(target, key),
    }),
  };
});

const START = new Date("2026-11-02T10:15:00Z");
const PRO_YEAR = { planId: "PRO", interval: "YEAR" } as const;

function fakeApi(
  manageUrl: string | null = "https://whop.com/billing/manage/mber_1/",
  members: Record<string, string[]> = {},
) {
  const checkouts: Parameters<BillingApi["createCheckout"]>[0][] = [];
  const api: BillingApi = {
    accountId: "biz_test",
    environment: "sandbox",
    async createCheckout(body) {
      checkouts.push(body);
      return { id: "ch_1" };
    },
    manageUrl: vi.fn(async () => manageUrl),
    memberIdsByEmail: vi.fn(async (email: string) => members[email] ?? []),
  };
  return { api, checkouts };
}

function subscribe(userId: string, status: "TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELED") {
  return prisma.subscription.create({
    data: {
      userId,
      providerSubscriptionId: `mem_${userId}`,
      planId: "PLUS",
      interval: "MONTH",
      status,
      currentPeriodStart: START,
      currentPeriodEnd: START,
      weekAnchorAt: START,
    },
  });
}

beforeEach(async () => {
  overrides.BILLING_ENABLED = true;
  overrides.BETTER_AUTH_URL = "https://app.example.com";
  await resetDatabase();
});
afterAll(() => prisma.$disconnect());

describe("startCheckout", () => {
  it("offers the trial plan to an account that never had a subscription", async () => {
    const user = await createUser();
    const { api, checkouts } = fakeApi();

    const checkout = await startCheckout(user.id, PRO_YEAR, api);

    expect(checkout).toEqual({
      checkoutId: "ch_1",
      environment: "sandbox",
      returnUrl: "https://app.example.com/billing?checkout=done",
      trial: true,
    });
    expect(checkouts).toEqual([
      {
        account_id: "biz_test",
        variant_id: "plan_pro_y",
        metadata: { elevate_user_id: user.id, elevate_plan: "PRO", elevate_interval: "YEAR" },
        redirect_url: "https://app.example.com/billing?checkout=done",
      },
    ]);
  });

  it("returns to the local app but leaves the http address out of Whop's configuration", async () => {
    overrides.BETTER_AUTH_URL = "http://localhost:3000";
    const user = await createUser();
    const { api, checkouts } = fakeApi();

    const checkout = await startCheckout(user.id, PRO_YEAR, api);

    expect(checkout.returnUrl).toBe("http://localhost:3000/billing?checkout=done");
    expect(checkouts[0]?.redirect_url).toBeUndefined();
  });

  it("uses the plan without a trial once the account has claimed a trial", async () => {
    const user = await createUser();
    await prisma.trialClaim.create({
      data: { userId: user.id, provider: "WHOP", providerSubscriptionId: "mem_old" },
    });
    const { api, checkouts } = fakeApi();

    const checkout = await startCheckout(user.id, PRO_YEAR, api);

    expect(checkouts[0]?.variant_id).toBe("plan_pro_y_paid");
    expect(checkout.trial).toBe(false);
  });

  it("uses the plan without a trial when the Whop buyer with this email had one on another account", async () => {
    const other = await createUser();
    await prisma.trialClaim.create({
      data: {
        userId: other.id,
        provider: "WHOP",
        providerSubscriptionId: "mem_other",
        whopMemberId: "mber_1",
      },
    });
    const user = await createUser({ email: "buyer@example.com" });
    const { api, checkouts } = fakeApi(null, { "buyer@example.com": ["mber_1"] });

    const checkout = await startCheckout(user.id, PRO_YEAR, api);

    expect(checkouts[0]?.variant_id).toBe("plan_pro_y_paid");
    expect(checkout.trial).toBe(false);
  });

  it("still offers the trial when the Whop lookup fails", async () => {
    const user = await createUser();
    const { api, checkouts } = fakeApi();
    vi.mocked(api.memberIdsByEmail).mockRejectedValueOnce(new Error("Whop is down"));
    vi.spyOn(console, "error").mockImplementationOnce(() => {});

    await startCheckout(user.id, PRO_YEAR, api);

    expect(checkouts[0]?.variant_id).toBe("plan_pro_y");
  });

  it("uses the plan without a trial after an ended subscription", async () => {
    const user = await createUser();
    await subscribe(user.id, "CANCELED");
    const { api, checkouts } = fakeApi();

    await startCheckout(user.id, PRO_YEAR, api);

    expect(checkouts[0]?.variant_id).toBe("plan_pro_y_paid");
  });

  it.each(["TRIALING", "ACTIVE", "PAST_DUE"] as const)(
    "refuses a second subscription while one is %s",
    async (status) => {
      const user = await createUser();
      await subscribe(user.id, status);
      const { api, checkouts } = fakeApi();

      await expect(startCheckout(user.id, PRO_YEAR, api)).rejects.toMatchObject({
        status: 409,
        details: { code: "SUBSCRIPTION_EXISTS" },
      });
      expect(checkouts).toHaveLength(0);
    },
  );
});

describe("getBillingAccount", () => {
  it("reports the subscription and whether a trial is still available", async () => {
    const user = await createUser();
    expect(await getBillingAccount(user.id)).toMatchObject({
      subscription: null,
      subscribed: false,
      trialAvailable: true,
    });

    await subscribe(user.id, "PAST_DUE");
    expect(await getBillingAccount(user.id)).toMatchObject({
      subscription: { status: "PAST_DUE" },
      subscribed: true,
      trialAvailable: false,
    });
  });

  it("reports a refused trial until the account subscribes", async () => {
    const user = await createUser();
    await prisma.trialClaim.create({
      data: {
        userId: user.id,
        provider: "WHOP",
        providerSubscriptionId: "mem_refused",
        deniedAt: START,
      },
    });
    expect(await getBillingAccount(user.id)).toMatchObject({
      trialAvailable: false,
      trialRefused: true,
    });

    await subscribe(user.id, "ACTIVE");
    expect((await getBillingAccount(user.id)).trialRefused).toBe(false);
  });
});

describe("mustChoosePlan", () => {
  it("sends an account that never subscribed to the plans", async () => {
    const user = await createUser();
    expect(await mustChoosePlan(user.id)).toBe(true);
  });

  it("lets through a subscriber, even after the subscription ended", async () => {
    const user = await createUser();
    await subscribe(user.id, "CANCELED");
    expect(await mustChoosePlan(user.id)).toBe(false);
  });

  it("lets through an account with access granted by Elevate Studio", async () => {
    const user = await createUser();
    await prisma.accessGrant.create({
      data: { email: user.email, planId: "PRO", startsAt: START },
    });
    expect(await mustChoosePlan(user.id)).toBe(false);
  });

  it("never redirects while billing is off", async () => {
    overrides.BILLING_ENABLED = false;
    const user = await createUser();
    expect(await mustChoosePlan(user.id)).toBe(false);
  });
});

describe("manageBillingUrl", () => {
  it("returns the Whop billing portal of the user's membership", async () => {
    const user = await createUser();
    await subscribe(user.id, "ACTIVE");
    const { api } = fakeApi();

    expect(await manageBillingUrl(user.id, api)).toBe("https://whop.com/billing/manage/mber_1/");
    expect(api.manageUrl).toHaveBeenCalledWith(`mem_${user.id}`);
  });

  it("fails without a subscription or a portal link", async () => {
    const user = await createUser();
    await expect(manageBillingUrl(user.id, fakeApi().api)).rejects.toMatchObject({ status: 404 });

    await subscribe(user.id, "ACTIVE");
    await expect(manageBillingUrl(user.id, fakeApi(null).api)).rejects.toMatchObject({
      status: 422,
    });
  });
});
