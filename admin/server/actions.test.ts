import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Admin } from "./session";

const state = vi.hoisted(() => ({ admin: null as Admin | null }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.mock("./session", async () => {
  const can = (admin: Admin, access: string) =>
    access === "owner" ? admin.owner : (admin.permissions as string[]).includes(access);
  return { can, getAdmin: async () => state.admin };
});

const { runAdminAction } = await import("./actions");

function admin(overrides: Partial<Admin> = {}): Admin {
  return {
    id: "admin-1",
    email: "admin@example.com",
    name: "",
    root: false,
    twoFactorEnabled: true,
    roleName: "Support",
    owner: false,
    permissions: ["users.view"],
    ...overrides,
  };
}

beforeEach(() => {
  state.admin = null;
});

describe("admin actions", () => {
  it("runs the task when the role has the permission", async () => {
    state.admin = admin();
    const task = vi.fn(async () => "done");
    expect(await runAdminAction("users.view", task)).toEqual({ ok: true, data: "done" });
    expect(task).toHaveBeenCalledWith(state.admin);
  });

  it("refuses a permission the role doesn't have, without running the task", async () => {
    state.admin = admin();
    const task = vi.fn(async () => "done");
    expect(await runAdminAction("billing.refund", task)).toEqual({
      ok: false,
      error: "Your role doesn't allow this",
    });
    expect(await runAdminAction("owner", task)).toMatchObject({ ok: false });
    expect(task).not.toHaveBeenCalled();
  });

  it("lets an owner manage roles and admins", async () => {
    state.admin = admin({ owner: true, roleName: "Owner" });
    expect(await runAdminAction("owner", async () => 1)).toEqual({ ok: true, data: 1 });
  });

  it("refuses without a signed-in admin or before two-factor is set up", async () => {
    const task = vi.fn(async () => "done");
    expect(await runAdminAction("users.view", task)).toMatchObject({ ok: false });
    state.admin = admin({ twoFactorEnabled: false });
    expect(await runAdminAction("users.view", task)).toMatchObject({ ok: false });
    expect(task).not.toHaveBeenCalled();
  });
});
