import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { resetDatabase } from "@/test/db";
import type { Admin } from "./session";

const state = vi.hoisted(() => ({ admin: null as Admin | null }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1", "user-agent": "Test browser" }),
}));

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
    name: "Ann",
    root: false,
    twoFactorEnabled: true,
    roleName: "Support",
    owner: false,
    permissions: ["users.view"],
    ...overrides,
  };
}

const roleTarget = { type: "role" as const, id: "role-1", label: "Support" };

beforeEach(async () => {
  await resetDatabase();
  state.admin = null;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("admin actions", () => {
  it("runs the task and writes who did what to the activity log", async () => {
    state.admin = admin();
    const result = await runAdminAction(
      { access: "users.view", action: "role.delete", reason: "  Not used any more  " },
      async ({ admin: actor }) => ({
        data: actor.email,
        target: roleTarget,
        details: { permissions: ["users.view"] },
      }),
    );
    expect(result).toEqual({ ok: true, data: "admin@example.com" });
    expect(await prisma.adminAuditEntry.findMany()).toEqual([
      expect.objectContaining({
        actorKind: "ADMIN",
        actorId: "admin-1",
        actorEmail: "admin@example.com",
        actorName: "Ann",
        actorRole: "Support",
        action: "role.delete",
        targetType: "role",
        targetId: "role-1",
        targetLabel: "Support",
        reason: "Not used any more",
        details: { permissions: ["users.view"] },
        ipAddress: "203.0.113.7",
        userAgent: "Test browser",
      }),
    ]);
  });

  it("refuses a permission the role doesn't have, without running the task", async () => {
    state.admin = admin();
    const task = vi.fn(async () => ({ data: "done" }));
    expect(await runAdminAction({ access: "billing.refund", action: "role.delete" }, task)).toEqual(
      { ok: false, error: "Your role doesn't allow this" },
    );
    expect(await runAdminAction({ access: "owner", action: "role.delete" }, task)).toMatchObject({
      ok: false,
    });
    expect(task).not.toHaveBeenCalled();
    expect(await prisma.adminAuditEntry.count()).toBe(0);
  });

  it("lets an owner manage roles and admins", async () => {
    state.admin = admin({ owner: true, roleName: "Owner" });
    expect(
      await runAdminAction({ access: "owner", action: "role.create" }, async () => ({ data: 1 })),
    ).toEqual({ ok: true, data: 1 });
  });

  it("refuses without a signed-in admin or before two-factor is set up", async () => {
    const task = vi.fn(async () => ({ data: "done" }));
    expect(
      await runAdminAction({ access: "users.view", action: "role.create" }, task),
    ).toMatchObject({ ok: false });
    state.admin = admin({ twoFactorEnabled: false });
    expect(
      await runAdminAction({ access: "users.view", action: "role.create" }, task),
    ).toMatchObject({ ok: false });
    expect(task).not.toHaveBeenCalled();
  });

  it("undoes the change when the task fails, and logs nothing", async () => {
    state.admin = admin({ owner: true });
    const result = await runAdminAction(
      { access: "owner", action: "role.create" },
      async ({ db }) => {
        await db.adminRole.create({ data: { name: "Half done" } });
        throw new Error("boom");
      },
    );
    expect(result).toMatchObject({ ok: false });
    expect(await prisma.adminRole.count({ where: { name: "Half done" } })).toBe(0);
    expect(await prisma.adminAuditEntry.count()).toBe(0);
  });

  it("drops a reason for an action that doesn't take one", async () => {
    state.admin = admin({ owner: true });
    await runAdminAction(
      { access: "owner", action: "role.create", reason: "ignored" },
      async () => ({
        data: null,
      }),
    );
    expect(await prisma.adminAuditEntry.findFirst()).toMatchObject({ reason: null });
  });

  it("runs the superadmin's actions without a trace in the log", async () => {
    state.admin = admin({ root: true, owner: true, name: "Superadmin", roleName: "Superadmin" });
    const result = await runAdminAction(
      { access: "owner", action: "role.create" },
      async ({ db }) => {
        const role = await db.adminRole.create({ data: { name: "Made by root" } });
        return { data: role.name };
      },
    );
    expect(result).toEqual({ ok: true, data: "Made by root" });
    expect(await prisma.adminRole.count({ where: { name: "Made by root" } })).toBe(1);
    expect(await prisma.adminAuditEntry.count()).toBe(0);
  });
});
