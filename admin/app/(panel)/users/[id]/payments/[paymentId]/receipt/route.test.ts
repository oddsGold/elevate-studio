import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Admin } from "@admin/server/session";

const state = vi.hoisted(() => ({
  admin: null as Admin | null,
  receiptUrl: vi.fn<(userId: string, paymentId: string) => Promise<string>>(),
}));

vi.mock("@admin/server/session", async () => {
  const can = (admin: Admin, access: string) =>
    access === "owner" ? admin.owner : (admin.permissions as string[]).includes(access);
  return { can, getAdmin: async () => state.admin };
});

vi.mock("@/server/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("@/server/env")>();
  return {
    env: new Proxy(env, {
      get: (target, key) => (key === "BILLING_ENABLED" ? true : Reflect.get(target, key)),
    }),
  };
});

vi.mock("@/server/modules/billing/account", () => ({ billingAvailable: () => true }));

vi.mock("@/server/modules/billing/manage", () => ({ receiptUrl: state.receiptUrl }));

const { GET } = await import("./route");

function admin(overrides: Partial<Admin> = {}): Admin {
  return {
    id: "admin-1",
    email: "admin@example.com",
    name: "Ann",
    root: false,
    twoFactorEnabled: true,
    roleName: "Viewer",
    owner: false,
    permissions: ["users.view"],
    ...overrides,
  };
}

const open = () =>
  GET(new Request("http://localhost:3001/users/user-1/payments/pay_1/receipt"), {
    params: Promise.resolve({ id: "user-1", paymentId: "pay_1" }),
  });

beforeEach(() => {
  state.admin = null;
  state.receiptUrl.mockReset();
});

describe("GET /users/[id]/payments/[paymentId]/receipt", () => {
  it("hides receipts from admins who can't see users or skipped two-factor", async () => {
    for (const current of [
      null,
      admin({ permissions: ["dashboard.view"] }),
      admin({ twoFactorEnabled: false }),
    ]) {
      state.admin = current;
      expect((await open()).status).toBe(404);
    }
    expect(state.receiptUrl).not.toHaveBeenCalled();
  });

  it("sends the admin to the receipt Whop made for this user's payment", async () => {
    state.admin = admin();
    state.receiptUrl.mockResolvedValue("https://whop.example/receipt.pdf");

    const response = await open();

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://whop.example/receipt.pdf");
    expect(state.receiptUrl).toHaveBeenCalledWith("user-1", "pay_1");
  });

  it("answers 404 when the payment isn't this user's or has no receipt", async () => {
    state.admin = admin();
    state.receiptUrl.mockRejectedValue(new Error("Payment not found"));

    expect((await open()).status).toBe(404);
  });
});
