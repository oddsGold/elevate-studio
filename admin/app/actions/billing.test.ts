import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { unprocessable } from "@/server/http/errors";
import { createUser, resetDatabase } from "@/test/db";
import type { Admin } from "@admin/server/session";

const state = vi.hoisted(() => ({ admin: null as Admin | null }));
const manage = vi.hoisted(() => ({
  cancelSubscription: vi.fn(async () => {}),
  resumeSubscription: vi.fn(async () => {}),
  cancelSubscriptionNow: vi.fn(async () => ({
    status: "CANCELED",
    filesDeleteAt: null,
    providerSubscriptionId: "mem_a",
  })),
  refundBillingPayment: vi.fn(
    async (): Promise<{
      amount: { currency: string; amount: string };
      full: boolean;
      purpose: string | null;
    }> => ({ amount: { currency: "usd", amount: "20.50" }, full: false, purpose: null }),
  ),
  payFailedPayment: vi.fn(
    async (): Promise<
      { status: "paid" } | { status: "pending" } | { status: "failed"; message: string }
    > => ({ status: "paid" }),
  ),
}));

vi.mock("@/server/modules/billing/manage", () => manage);

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "user-agent": "Test browser" }),
}));

vi.mock("@admin/server/session", async () => {
  const can = (admin: Admin, access: string) =>
    access === "owner" ? admin.owner : (admin.permissions as string[]).includes(access);
  return { can, getAdmin: async () => state.admin };
});

const { cancelAtPeriodEndAction, cancelNowAction, refundAction, resumeAction, retryPaymentAction } =
  await import("./billing");

function admin(id: string, overrides: Partial<Admin> = {}): Admin {
  return {
    id,
    email: "admin@example.com",
    name: "Ann",
    root: false,
    twoFactorEnabled: true,
    roleName: "Support",
    owner: false,
    permissions: [
      "users.view",
      "billing.cancelAtPeriodEnd",
      "billing.cancelNow",
      "billing.refund",
      "billing.retry",
    ],
    ...overrides,
  };
}

const entries = () => prisma.adminAuditEntry.findMany({ orderBy: { createdAt: "asc" } });

beforeEach(async () => {
  await resetDatabase();
  vi.clearAllMocks();
  const me = await createUser({ email: "admin@example.com" });
  state.admin = admin(me.id);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("billing actions", () => {
  it("cancels at the period end, resumes and cancels right away, each with a log entry", async () => {
    const user = await createUser({ email: "payer@example.com" });

    expect(await cancelAtPeriodEndAction(user.id, "Asked by chat")).toEqual({
      ok: true,
      data: null,
    });
    expect(await resumeAction(user.id, "Changed their mind")).toEqual({ ok: true, data: null });
    expect(await cancelNowAction(user.id, "Fraud")).toMatchObject({
      ok: true,
      data: { status: "CANCELED" },
    });

    expect(manage.cancelSubscription).toHaveBeenCalledWith(user.id);
    expect(manage.resumeSubscription).toHaveBeenCalledWith(user.id);
    expect(manage.cancelSubscriptionNow).toHaveBeenCalledWith(user.id);
    expect(
      (await entries()).map((entry) => [entry.action, entry.reason, entry.targetLabel]),
    ).toEqual([
      ["billing.cancelAtPeriodEnd", "Asked by chat", "payer@example.com"],
      ["billing.resume", "Changed their mind", "payer@example.com"],
      ["billing.cancelNow", "Fraud", "payer@example.com"],
    ]);
  });

  it("refunds a payment and logs the amount", async () => {
    const user = await createUser();
    manage.refundBillingPayment.mockResolvedValueOnce({
      amount: { currency: "usd", amount: "25.00" },
      full: true,
      purpose: "usage_reset",
    });

    expect(
      await refundAction(user.id, { paymentId: "pay_1", amount: null }, "Charged twice"),
    ).toEqual({ ok: true, data: { amount: { currency: "usd", amount: "25.00" }, full: true } });

    expect(manage.refundBillingPayment).toHaveBeenCalledWith(user.id, "pay_1", null);
    expect(await entries()).toEqual([
      expect.objectContaining({
        action: "billing.refund",
        reason: "Charged twice",
        details: {
          payment: "pay_1",
          refunded: "$25.00 (all that was left)",
          for: "Usage reset",
        },
      }),
    ]);
  });

  it("logs what happened to a retried payment", async () => {
    const user = await createUser();
    manage.payFailedPayment.mockResolvedValueOnce({
      status: "failed",
      message: "Insufficient funds",
    });

    expect(await retryPaymentAction(user.id, "User topped up")).toEqual({
      ok: true,
      data: { status: "failed", message: "Insufficient funds" },
    });
    expect((await entries())[0]).toMatchObject({
      action: "billing.retry",
      details: { result: "Declined: Insufficient funds" },
    });
  });

  it("needs a reason and the permission, and logs nothing when Whop refuses", async () => {
    const user = await createUser();

    expect(await cancelNowAction(user.id, " ")).toMatchObject({ ok: false });
    state.admin = admin(state.admin!.id, { permissions: ["users.view"] });
    expect(await refundAction(user.id, { paymentId: "pay_1", amount: 5 }, "Goodwill")).toEqual({
      ok: false,
      error: "Your role doesn't allow this",
    });
    state.admin = admin(state.admin.id);
    manage.refundBillingPayment.mockRejectedValueOnce(
      unprocessable("This payment can't be refunded", { code: "NOT_REFUNDABLE" }),
    );
    expect(await refundAction(user.id, { paymentId: "pay_1", amount: 5 }, "Goodwill")).toEqual({
      ok: false,
      error: "This payment can't be refunded",
    });

    expect(manage.cancelSubscriptionNow).not.toHaveBeenCalled();
    expect(await entries()).toEqual([]);
  });
});
