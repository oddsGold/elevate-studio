import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { ApiError } from "@/server/http/errors";
import { assertStorageAvailable, getAccess } from "@/server/modules/access";
import { reserveUsage } from "@/server/modules/usage/ledger";
import { billingOwnerOf, currentUsagePeriod, WEEK_MS } from "@/server/modules/usage/period";
import { getUsageSummary } from "@/server/modules/usage/summary";
import { PLANS, weeklyBudgetMicroUsd } from "@/shared/constants/plans";
import { createUser, resetDatabase } from "@/test/db";
import { activeGrant, grantAccess, listGrants, revokeAccess } from ".";

const billing = vi.hoisted(() => ({ enabled: true }));

vi.mock("@/server/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("@/server/env")>();
  return {
    env: new Proxy(env, {
      get: (target, key) =>
        key === "BILLING_ENABLED" ? billing.enabled : Reflect.get(target, key),
    }),
  };
});

const DAY_MS = 24 * 60 * 60 * 1000;
const START = new Date("2026-11-02T10:15:00Z");
const TB = 1_000_000_000_000n;

const at = (ms: number) => new Date(START.getTime() + ms);

async function useUpWeek(userId: string, now: Date) {
  const period = await currentUsagePeriod(await billingOwnerOf(userId, now), now);
  await prisma.usagePeriod.update({
    where: { id: period!.id },
    data: { usedMicroUsd: period!.budgetMicroUsd },
  });
}

function subscribe(userId: string, status: "ACTIVE" | "CANCELED", planId = "PLUS") {
  return prisma.subscription.create({
    data: {
      userId,
      providerSubscriptionId: `mem_${userId}`,
      planId,
      interval: "MONTH",
      status,
      currentPeriodStart: START,
      currentPeriodEnd: at(30 * DAY_MS),
      weekAnchorAt: START,
    },
  });
}

async function errorOf(promise: Promise<unknown>) {
  try {
    await promise;
    return null;
  } catch (error) {
    return error instanceof ApiError ? { status: error.status, details: error.details } : error;
  }
}

beforeEach(async () => {
  billing.enabled = true;
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("grantAccess", () => {
  it("gives a plan to someone who signs up later", async () => {
    const result = await grantAccess({ email: " Friend@Example.com ", plan: "PRO" }, START);
    expect(result).toMatchObject({ userId: null, replaced: false, paidSubscription: false });
    expect(result.grant).toMatchObject({ email: "friend@example.com", planId: "PRO" });

    const user = await createUser({ email: "friend@example.com" });
    const access = await getAccess(user.id, at(DAY_MS));

    expect(access.status).toBe("ACTIVE");
    expect(access.plan?.id).toBe("PRO");
    expect(access.canCreate).toBe(true);
    expect(access.unlimited).toBe(false);
    expect(access.storage.quotaBytes).toBe(BigInt(PLANS.PRO.storageBytes));
  });

  it("ignores the grant until the email is verified", async () => {
    await grantAccess({ email: "friend@example.com", plan: "MAX" }, START);
    const user = await createUser({ email: "friend@example.com" });
    await prisma.user.update({ where: { id: user.id }, data: { emailVerified: false } });

    expect((await getAccess(user.id, at(DAY_MS))).status).toBe("NONE");
  });

  it("counts the week from the day access was given", async () => {
    const user = await createUser();
    await grantAccess({ email: user.email, plan: "PLUS" }, START);

    const period = await currentUsagePeriod(
      await billingOwnerOf(user.id, at(9 * DAY_MS)),
      at(9 * DAY_MS),
    );

    expect(period).toMatchObject({
      startsAt: at(WEEK_MS),
      planId: "PLUS",
      budgetMicroUsd: BigInt(weeklyBudgetMicroUsd(PLANS.PLUS)),
    });
  });

  it("blocks at the weekly limit of the plan", async () => {
    const user = await createUser();
    await grantAccess({ email: user.email, plan: "PLUS" }, START);
    await useUpWeek(user.id, at(DAY_MS));

    const access = await getAccess(user.id, at(DAY_MS));
    expect(access.canCreate).toBe(false);
    expect(
      await errorOf(
        reserveUsage({ userId: user.id, kind: "CHAT", costMicroUsd: 1, ttlMs: DAY_MS }, at(DAY_MS)),
      ),
    ).toMatchObject({ status: 402, details: { code: "USAGE_LIMIT_REACHED" } });
  });

  it("records usage but blocks nothing when unlimited", async () => {
    const user = await createUser({ storageUsedBytes: 5n * TB });
    await grantAccess({ email: user.email, plan: "UNLIMITED" }, START);
    await useUpWeek(user.id, at(DAY_MS));

    const access = await getAccess(user.id, at(DAY_MS));
    expect(access).toMatchObject({ status: "ACTIVE", canCreate: true, unlimited: true });
    expect(() => assertStorageAvailable(access, TB)).not.toThrow();

    const hold = await reserveUsage(
      { userId: user.id, kind: "CHAT", costMicroUsd: 300, ttlMs: DAY_MS },
      at(DAY_MS),
    );
    expect(hold.amountMicroUsd).toBe(1000n);

    const summary = await getUsageSummary(user.id, { now: at(DAY_MS) });
    expect(summary).toMatchObject({ unlimited: true, canUseAi: true, canProcess: true });
    expect(summary.usedShare).toBeGreaterThanOrEqual(1);
  });

  it("keeps the storage quota of the plan", async () => {
    const user = await createUser({ storageUsedBytes: BigInt(PLANS.PLUS.storageBytes) });
    await grantAccess({ email: user.email, plan: "PLUS" }, START);

    const access = await getAccess(user.id, at(DAY_MS));

    expect(() => assertStorageAvailable(access, 1n)).toThrow("Storage quota exceeded");
  });

  it("wins over a paid subscription and warns about it", async () => {
    const user = await createUser();
    await subscribe(user.id, "ACTIVE", "PLUS");

    const result = await grantAccess({ email: user.email, plan: "MAX" }, START);

    expect(result).toMatchObject({ userId: user.id, paidSubscription: true });
    expect((await getAccess(user.id, at(DAY_MS))).plan?.id).toBe("MAX");
  });

  it("replaces the active grant and keeps the history", async () => {
    const user = await createUser();
    await grantAccess({ email: user.email, plan: "PLUS" }, START);

    const result = await grantAccess({ email: user.email, plan: "PRO" }, at(DAY_MS));

    expect(result.replaced).toBe(true);
    expect((await activeGrant(user.email, at(DAY_MS)))?.planId).toBe("PRO");
    expect(await prisma.accessGrant.count()).toBe(2);
  });

  it("rejects a bad email or an end date in the past", async () => {
    expect(await errorOf(grantAccess({ email: "nope", plan: "PLUS" }, START))).toMatchObject({
      status: 400,
    });
    expect(
      await errorOf(grantAccess({ email: "a@example.com", plan: "PLUS", endsAt: START }, START)),
    ).toMatchObject({ status: 400 });
  });
});

describe("when access ends", () => {
  it("acts like a canceled subscription after the end date", async () => {
    const user = await createUser();
    await grantAccess({ email: user.email, plan: "PRO", endsAt: at(10 * DAY_MS) }, START);

    expect((await getAccess(user.id, at(9 * DAY_MS))).status).toBe("ACTIVE");
    const access = await getAccess(user.id, at(10 * DAY_MS));

    expect(access).toMatchObject({ status: "NONE", canCreate: false, canOpenEditor: false });
  });

  it("goes back to the user's own subscription after a revoke", async () => {
    const user = await createUser();
    await subscribe(user.id, "CANCELED");
    await grantAccess({ email: user.email, plan: "MAX" }, START);

    await revokeAccess(user.email, {}, at(DAY_MS));

    expect((await getAccess(user.id, at(DAY_MS))).status).toBe("CANCELED");
  });

  it("fails to revoke when nothing is active", async () => {
    expect(await errorOf(revokeAccess("a@example.com", {}, START))).toMatchObject({ status: 404 });
  });
});

describe("listGrants", () => {
  it("shows the state, the account and who changed it", async () => {
    const admin = await createUser({ email: "admin@example.com" });
    const user = await createUser({ email: "user@example.com" });
    await grantAccess({ email: user.email, plan: "UNLIMITED", byUserId: admin.id }, START);
    await grantAccess({ email: "ended@example.com", plan: "PLUS", endsAt: at(DAY_MS) }, START);
    await grantAccess({ email: "gone@example.com", plan: "PRO", note: "team" }, START);
    await revokeAccess("gone@example.com", { byUserId: admin.id }, at(DAY_MS));

    const grants = await listGrants({ now: at(2 * DAY_MS) });
    const byEmail = Object.fromEntries(grants.map((grant) => [grant.email, grant]));

    expect(byEmail["user@example.com"]).toMatchObject({
      plan: "UNLIMITED",
      state: "ACTIVE",
      userId: user.id,
      createdBy: "admin@example.com",
    });
    expect(byEmail["ended@example.com"]).toMatchObject({ state: "ENDED", userId: null });
    expect(byEmail["gone@example.com"]).toMatchObject({
      state: "REVOKED",
      note: "team",
      revokedBy: "admin@example.com",
    });
  });
});

describe("grants inside a transaction", () => {
  it("rolls back a grant and a revoke with the caller's transaction", async () => {
    const user = await createUser();
    await grantAccess({ email: user.email, plan: "PLUS" }, START);

    await expect(
      prisma.$transaction(async (tx) => {
        await grantAccess({ email: user.email, plan: "PRO" }, at(DAY_MS), tx);
        await revokeAccess(user.email, {}, at(DAY_MS), tx);
        throw new Error("audit failed");
      }),
    ).rejects.toThrow("audit failed");

    expect(await prisma.accessGrant.findMany()).toEqual([
      expect.objectContaining({ planId: "PLUS", revokedAt: null }),
    ]);
  });
});
