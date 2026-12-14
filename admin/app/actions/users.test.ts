import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { PLANS, weeklyBudgetMicroUsd } from "@/shared/constants/plans";
import { createUser, resetDatabase } from "@/test/db";
import type { Admin } from "@admin/server/session";

const state = vi.hoisted(() => ({ admin: null as Admin | null }));

vi.mock("@/server/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("@/server/env")>();
  return {
    env: new Proxy(env, {
      get: (target, key) => (key === "BILLING_ENABLED" ? true : Reflect.get(target, key)),
    }),
  };
});

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "user-agent": "Test browser" }),
}));

vi.mock("@admin/server/session", async () => {
  const can = (admin: Admin, access: string) =>
    access === "owner" ? admin.owner : (admin.permissions as string[]).includes(access);
  return { can, getAdmin: async () => state.admin };
});

const { addNoteAction, adjustUsageAction, freeResetAction, grantAccessAction, revokeAccessAction } =
  await import("./users");

const DAY_MS = 24 * 60 * 60 * 1000;
const BUDGET = BigInt(weeklyBudgetMicroUsd(PLANS.PLUS));

function admin(id: string, overrides: Partial<Admin> = {}): Admin {
  return {
    id,
    email: "admin@example.com",
    name: "Ann",
    root: false,
    twoFactorEnabled: true,
    roleName: "Support",
    owner: false,
    permissions: ["users.view", "users.notes", "usage.adjust", "usage.freeReset", "access.manage"],
    ...overrides,
  };
}

const superadmin = () =>
  admin("service-account", { root: true, owner: true, name: "Superadmin", email: "root@x.com" });

async function subscriber() {
  const user = await createUser();
  const start = new Date(Date.now() - DAY_MS);
  await prisma.subscription.create({
    data: {
      userId: user.id,
      providerSubscriptionId: `mem_${user.id}`,
      planId: "PLUS",
      interval: "MONTH",
      status: "ACTIVE",
      currentPeriodStart: start,
      currentPeriodEnd: new Date(start.getTime() + 30 * DAY_MS),
      weekAnchorAt: start,
    },
  });
  await prisma.usagePeriod.create({
    data: {
      userId: user.id,
      startsAt: start,
      endsAt: new Date(start.getTime() + 7 * DAY_MS),
      planId: "PLUS",
      budgetMicroUsd: BUDGET,
      containerReserveMicroUsd: 0n,
      usedMicroUsd: BUDGET / 2n,
    },
  });
  return user;
}

const week = (userId: string) => prisma.usagePeriod.findFirstOrThrow({ where: { userId } });
const entries = () => prisma.adminAuditEntry.findMany({ orderBy: { createdAt: "asc" } });

beforeEach(async () => {
  await resetDatabase();
  const me = await createUser({ email: "admin@example.com" });
  state.admin = admin(me.id);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("notes", () => {
  it("saves the note and logs it", async () => {
    const user = await createUser();

    expect(await addNoteAction(user.id, "Asked for a refund")).toMatchObject({ ok: true });

    expect(await prisma.adminUserNote.findMany()).toEqual([
      expect.objectContaining({ userId: user.id, text: "Asked for a refund", authorName: "Ann" }),
    ]);
    expect(await entries()).toEqual([
      expect.objectContaining({ action: "users.note", targetId: user.id, reason: null }),
    ]);
  });

  it("shows the superadmin as the author but keeps them out of the log", async () => {
    const user = await createUser();
    state.admin = superadmin();

    await addNoteAction(user.id, "Checked");

    expect(await prisma.adminUserNote.findFirstOrThrow()).toMatchObject({
      authorName: "Superadmin",
      authorEmail: null,
    });
    expect(await entries()).toEqual([]);
  });

  it("refuses an admin without the permission", async () => {
    const user = await createUser();
    state.admin = admin(state.admin!.id, { permissions: ["users.view"] });

    expect(await addNoteAction(user.id, "Hi")).toEqual({
      ok: false,
      error: "Your role doesn't allow this",
    });
    expect(await prisma.adminUserNote.count()).toBe(0);
  });
});

describe("usage", () => {
  it("gives back a share of the week with a reason", async () => {
    const user = await subscriber();

    const result = await adjustUsageAction(
      user.id,
      { direction: "giveBack", percent: 20 },
      "Proxy failed",
    );

    expect(result).toMatchObject({ ok: true });
    expect((await week(user.id)).usedMicroUsd).toBe(
      BUDGET / 2n - BigInt(Math.round(Number(BUDGET) * 0.2)),
    );
    expect(await entries()).toEqual([
      expect.objectContaining({
        action: "usage.adjust",
        targetId: user.id,
        targetLabel: user.email,
        reason: "Proxy failed",
        details: expect.objectContaining({ change: expect.stringMatching(/^Gave back 20% /) }),
      }),
    ]);
  });

  it("needs a reason and a sensible share", async () => {
    const user = await subscriber();

    expect(
      await adjustUsageAction(user.id, { direction: "charge", percent: 10 }, " "),
    ).toMatchObject({ ok: false, error: "Enter a reason" });
    expect(
      await adjustUsageAction(user.id, { direction: "charge", percent: 150 }, "Test"),
    ).toMatchObject({ ok: false });
    expect((await week(user.id)).usedMicroUsd).toBe(BUDGET / 2n);
    expect(await entries()).toEqual([]);
  });

  it("resets the week for free", async () => {
    const user = await subscriber();

    expect(await freeResetAction(user.id, "Our bug")).toMatchObject({ ok: true });

    expect((await week(user.id)).usedMicroUsd).toBe(0n);
    expect(await prisma.usageEntry.findFirstOrThrow()).toMatchObject({
      type: "RESET",
      units: expect.objectContaining({ free: true, reason: "Our bug" }),
    });
    expect(await entries()).toEqual([
      expect.objectContaining({ action: "usage.freeReset", reason: "Our bug" }),
    ]);
  });
});

describe("free access", () => {
  it("gives access until the end of the chosen day and logs who gave it", async () => {
    const user = await createUser();
    const until = new Date(Date.now() + 10 * DAY_MS).toISOString().slice(0, 10);

    const result = await grantAccessAction(user.id, { plan: "PRO", endsOn: until }, "Partner");

    expect(result).toEqual({
      ok: true,
      data: { replaced: false, paidSubscription: false, emailVerified: true },
    });
    expect(await prisma.accessGrant.findFirstOrThrow()).toMatchObject({
      email: user.email,
      planId: "PRO",
      note: "Partner",
      createdById: state.admin!.id,
      endsAt: new Date(new Date(`${until}T00:00:00Z`).getTime() + DAY_MS),
    });
    expect(await entries()).toEqual([
      expect.objectContaining({
        action: "access.grant",
        reason: "Partner",
        details: { plan: "Pro", until },
      }),
    ]);
  });

  it("takes access away, and nothing is logged when there is none", async () => {
    const user = await createUser();
    state.admin = superadmin();
    await grantAccessAction(user.id, { plan: "UNLIMITED" }, "Partner");
    expect(await prisma.accessGrant.findFirstOrThrow()).toMatchObject({
      unlimited: true,
      createdById: null,
    });
    const me = await createUser();
    state.admin = admin(me.id);

    expect(await revokeAccessAction(user.id, "Partnership ended")).toMatchObject({ ok: true });
    expect(await revokeAccessAction(user.id, "Again")).toMatchObject({ ok: false });

    expect(await prisma.accessGrant.findFirstOrThrow()).toMatchObject({ revokedById: me.id });
    expect(await entries()).toEqual([
      expect.objectContaining({
        action: "access.revoke",
        reason: "Partnership ended",
        details: { plan: "Unlimited", until: "No end" },
      }),
    ]);
  });

  it("refuses a past end date", async () => {
    const user = await createUser();

    expect(
      await grantAccessAction(user.id, { plan: "PLUS", endsOn: "2020-01-01" }, "Test"),
    ).toMatchObject({ ok: false, error: "The end date must be in the future" });
    expect(await prisma.accessGrant.count()).toBe(0);
  });
});
