import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { ApiError } from "@/server/http/errors";
import { grantAccess } from "@/server/modules/grants";
import { createUser, resetDatabase } from "@/test/db";
import { assertProjectAction } from ".";

const overrides = vi.hoisted((): Record<string, unknown> => ({ BILLING_ENABLED: true }));

vi.mock("@/server/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("@/server/env")>();
  return {
    env: new Proxy(env, {
      get: (target, key) =>
        typeof key === "string" && key in overrides ? overrides[key] : Reflect.get(target, key),
    }),
  };
});

const NOW = new Date("2026-11-20T10:00:00Z");

async function codeOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (err) {
    if (err instanceof ApiError) return err.details?.code;
    throw err;
  }
  return null;
}

async function subscribed(status: "ACTIVE" | "PAST_DUE" | "CANCELED") {
  const user = await createUser();
  await prisma.subscription.create({
    data: {
      userId: user.id,
      providerSubscriptionId: `mem_${user.id}`,
      planId: "PRO",
      interval: "MONTH",
      status,
      currentPeriodStart: NOW,
      currentPeriodEnd: NOW,
      weekAnchorAt: NOW,
    },
  });
  return user.id;
}

beforeEach(async () => {
  overrides.BILLING_ENABLED = true;
  await resetDatabase();
});
afterAll(() => prisma.$disconnect());

describe("assertProjectAction", () => {
  it("lets an open or overdue subscription do everything", async () => {
    for (const status of ["ACTIVE", "PAST_DUE"] as const) {
      const userId = await subscribed(status);
      for (const action of ["read", "write", "remove"] as const) {
        expect(await codeOf(assertProjectAction(userId, action, NOW))).toBeNull();
      }
    }
  });

  it("keeps reading and removing but not saving after the subscription ended", async () => {
    const userId = await subscribed("CANCELED");
    expect(await codeOf(assertProjectAction(userId, "read", NOW))).toBeNull();
    expect(await codeOf(assertProjectAction(userId, "remove", NOW))).toBeNull();
    expect(await codeOf(assertProjectAction(userId, "write", NOW))).toBe("SUBSCRIPTION_ENDED");
  });

  it("keeps everyone out who never subscribed", async () => {
    const user = await createUser();
    expect(await codeOf(assertProjectAction(user.id, "read", NOW))).toBe("SUBSCRIPTION_REQUIRED");
  });

  it("lets free access edit like a subscription", async () => {
    const user = await createUser();
    await grantAccess({ email: user.email, plan: "PLUS" }, new Date(NOW.getTime() - 1000));
    expect(await codeOf(assertProjectAction(user.id, "write", NOW))).toBeNull();
  });

  it("checks nothing while billing is off", async () => {
    overrides.BILLING_ENABLED = false;
    const user = await createUser();
    expect(await codeOf(assertProjectAction(user.id, "write", NOW))).toBeNull();
  });
});
