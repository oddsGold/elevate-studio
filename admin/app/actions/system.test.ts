import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { getSwitches } from "@/server/modules/system";
import { createUser, resetDatabase } from "@/test/db";
import type { Admin } from "@admin/server/session";

const state = vi.hoisted(() => ({ admin: null as Admin | null }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "user-agent": "Test browser" }),
}));

vi.mock("@admin/server/session", async () => {
  const can = (admin: Admin, access: string) =>
    access === "owner" ? admin.owner : (admin.permissions as string[]).includes(access);
  return { can, getAdmin: async () => state.admin };
});

const { setSwitchAction } = await import("./system");

function admin(id: string, permissions: string[] = ["system.switches"]): Admin {
  return {
    id,
    email: "admin@example.com",
    name: "Ann",
    root: false,
    twoFactorEnabled: true,
    roleName: "Support",
    owner: false,
    permissions: permissions as Admin["permissions"],
  };
}

const entries = () => prisma.adminAuditEntry.findMany({ orderBy: { createdAt: "asc" } });

beforeEach(async () => {
  await resetDatabase();
  await getSwitches({ fresh: true });
  const me = await createUser({ email: "admin@example.com" });
  state.admin = admin(me.id);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("setSwitchAction", () => {
  it("turns maintenance on and off and logs both", async () => {
    expect(
      await setSwitchAction("MAINTENANCE", true, "Database upgrade", " Back by 23:00 "),
    ).toEqual({ ok: true, data: null });
    expect((await getSwitches()).maintenance).toEqual({ note: "Back by 23:00" });

    expect(await setSwitchAction("MAINTENANCE", false, "Upgrade done")).toEqual({
      ok: true,
      data: null,
    });
    expect((await getSwitches()).maintenance).toBeNull();

    expect(
      (await entries()).map((entry) => [
        entry.action,
        entry.targetType,
        entry.targetId,
        entry.targetLabel,
        entry.reason,
        entry.details,
      ]),
    ).toEqual([
      [
        "system.switchOn",
        "switch",
        "MAINTENANCE",
        "Maintenance mode",
        "Database upgrade",
        { note: "Back by 23:00" },
      ],
      ["system.switchOff", "switch", "MAINTENANCE", "Maintenance mode", "Upgrade done", null],
    ]);
  });

  it("needs the permission and a reason", async () => {
    state.admin = admin(state.admin!.id, ["users.view"]);
    expect(await setSwitchAction("SIGNUP_CLOSED", true, "Spam")).toEqual({
      ok: false,
      error: "Your role doesn't allow this",
    });

    state.admin = admin(state.admin.id);
    expect(await setSwitchAction("SIGNUP_CLOSED", true, "  ")).toMatchObject({ ok: false });
    expect((await getSwitches()).signupClosed).toBe(false);
    expect(await entries()).toEqual([]);
  });

  it("refuses an unknown switch", async () => {
    expect(await setSwitchAction("EVERYTHING", true, "Why not")).toEqual({
      ok: false,
      error: "Unknown switch",
    });
  });
});
