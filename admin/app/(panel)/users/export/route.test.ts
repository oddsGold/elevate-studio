import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { createUser, resetDatabase } from "@/test/db";
import type { Admin } from "@admin/server/session";

const state = vi.hoisted(() => ({ admin: null as Admin | null }));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.7", "user-agent": "Test" }),
}));

vi.mock("@admin/server/session", async () => {
  const can = (admin: Admin, access: string) =>
    access === "owner" ? admin.owner : (admin.permissions as string[]).includes(access);
  return { can, getAdmin: async () => state.admin };
});

const { GET } = await import("./route");

function admin(overrides: Partial<Admin> = {}): Admin {
  return {
    id: "admin-1",
    email: "admin@example.com",
    name: "Ann",
    root: false,
    twoFactorEnabled: true,
    roleName: "Support",
    owner: false,
    permissions: ["users.view", "users.export"],
    ...overrides,
  };
}

const request = (query = "") => new Request(`http://localhost:3001/users/export${query}`);

beforeEach(async () => {
  await resetDatabase();
  state.admin = null;
});

afterAll(() => prisma.$disconnect());

describe("GET /users/export", () => {
  it("hides the export from admins without the permission or without two-factor", async () => {
    for (const current of [
      null,
      admin({ permissions: ["users.view"] }),
      admin({ twoFactorEnabled: false }),
    ]) {
      state.admin = current;
      expect((await GET(request())).status).toBe(404);
    }
    expect(await prisma.adminAuditEntry.count()).toBe(0);
  });

  it("returns the filtered users as CSV and logs the export", async () => {
    await createUser({ email: "anna@studio.com" });
    await createUser({ email: "bob@example.com" });
    state.admin = admin();

    const response = await GET(request("?q=studio&page=3&limit=25&sort=-storage"));
    const lines = (await response.text()).trimEnd().split("\r\n");

    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="users-/);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("anna@studio.com");
    expect(await prisma.adminAuditEntry.findMany()).toEqual([
      expect.objectContaining({
        action: "users.export",
        actorEmail: "admin@example.com",
        details: { filters: "q=studio", rows: 1 },
        ipAddress: "203.0.113.7",
      }),
    ]);
  });

  it("does not log exports by the superadmin", async () => {
    state.admin = admin({ root: true, owner: true });

    expect((await GET(request())).status).toBe(200);
    expect(await prisma.adminAuditEntry.count()).toBe(0);
  });
});
