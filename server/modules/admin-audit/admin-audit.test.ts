import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { resetDatabase } from "@/test/db";
import {
  auditActors,
  auditReason,
  listAuditEntries,
  recordAudit,
  requestInfo,
  SCRIPT_ACTOR,
  type AuditActor,
} from ".";

const ann: AuditActor = { kind: "ADMIN", id: "ann", email: "ann@example.com", name: "Ann" };
const bob: AuditActor = { kind: "ADMIN", id: "bob", email: "bob@example.com", name: "" };

async function entryAt(createdAt: string, entry: Parameters<typeof recordAudit>[1]) {
  await recordAudit(prisma, entry);
  const last = await prisma.adminAuditEntry.findFirst({ orderBy: { createdAt: "desc" } });
  await prisma.$executeRaw`ALTER TABLE admin_audit_entry DISABLE TRIGGER admin_audit_entry_append_only`;
  await prisma.adminAuditEntry.update({
    where: { id: last!.id },
    data: { createdAt: new Date(createdAt) },
  });
  await prisma.$executeRaw`ALTER TABLE admin_audit_entry ENABLE TRIGGER admin_audit_entry_append_only`;
}

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("admin activity log", () => {
  it("can't be changed or deleted", async () => {
    await recordAudit(prisma, { actor: ann, action: "role.create" });
    const entry = await prisma.adminAuditEntry.findFirstOrThrow();
    await expect(
      prisma.adminAuditEntry.update({ where: { id: entry.id }, data: { reason: "edited" } }),
    ).rejects.toThrow();
    await expect(prisma.adminAuditEntry.delete({ where: { id: entry.id } })).rejects.toThrow();
    await expect(prisma.adminAuditEntry.deleteMany()).rejects.toThrow();
    expect(await prisma.adminAuditEntry.findFirstOrThrow()).toMatchObject({ reason: null });
  });

  it("filters by admin, action, dates and text, newest first", async () => {
    await entryAt("2026-12-01T10:00:00Z", { actor: ann, action: "auth.signIn" });
    await entryAt("2026-12-02T10:00:00Z", {
      actor: ann,
      action: "role.delete",
      target: { type: "role", id: "r1", label: "Support" },
      reason: "Duplicate role",
    });
    await entryAt("2026-12-03T23:59:00Z", { actor: bob, action: "admin.remove" });
    await entryAt("2026-12-04T10:00:00Z", { actor: SCRIPT_ACTOR, action: "admin.add" });

    const actions = async (filters: Parameters<typeof listAuditEntries>[0]) =>
      (await listAuditEntries(filters)).entries.map((entry) => entry.action);

    expect(await actions({})).toEqual(["admin.add", "admin.remove", "role.delete", "auth.signIn"]);
    expect(await actions({ actor: "ADMIN:ann" })).toEqual(["role.delete", "auth.signIn"]);
    expect(await actions({ actor: "SCRIPT" })).toEqual(["admin.add"]);
    expect(await actions({ action: "group:Admins" })).toEqual(["admin.add", "admin.remove"]);
    expect(await actions({ action: "auth.signIn" })).toEqual(["auth.signIn"]);
    expect(await actions({ action: "unknown" })).toHaveLength(4);
    expect(await actions({ from: "2026-12-02", to: "2026-12-03" })).toEqual([
      "admin.remove",
      "role.delete",
    ]);
    expect(await actions({ q: "support" })).toEqual(["role.delete"]);
    expect(await actions({ q: "duplicate" })).toEqual(["role.delete"]);
    expect(await actions({ q: "BOB@" })).toEqual(["admin.remove"]);
  });

  it("pages through the log", async () => {
    for (let index = 0; index < 51; index++) {
      await recordAudit(prisma, { actor: ann, action: "auth.signIn" });
    }
    expect(await listAuditEntries({})).toMatchObject({ total: 51, page: 1, pages: 2 });
    const last = await listAuditEntries({ page: 5 });
    expect(last).toMatchObject({ page: 2 });
    expect(last.entries).toHaveLength(1);
  });

  it("lists each admin once for the filter", async () => {
    await recordAudit(prisma, { actor: ann, action: "auth.signIn" });
    await recordAudit(prisma, { actor: ann, action: "role.create" });
    await recordAudit(prisma, { actor: SCRIPT_ACTOR, action: "admin.add" });
    expect(await auditActors()).toEqual(
      expect.arrayContaining([
        { value: "ADMIN:ann", label: "ann@example.com" },
        { value: "SCRIPT", label: "Command line" },
      ]),
    );
    expect(await auditActors()).toHaveLength(2);
  });

  it("checks the reason against the action", () => {
    expect(auditReason("role.create", "why")).toBeNull();
    expect(auditReason("role.delete", "  why  ")).toBe("why");
    expect(auditReason("role.delete", "   ")).toBeNull();
    expect(() => auditReason("role.delete", "x".repeat(501))).toThrow("at most 500");
  });

  it("takes the first forwarded address", () => {
    expect(
      requestInfo(new Headers({ "x-forwarded-for": "198.51.100.1, 10.0.0.1", "user-agent": "UA" })),
    ).toEqual({ ipAddress: "198.51.100.1", userAgent: "UA" });
    expect(requestInfo(null)).toEqual({ ipAddress: null, userAgent: null });
  });
});

describe("activity about one user", () => {
  it("lists only the entries about that user", async () => {
    const target = (id: string) => ({ type: "user" as const, id, label: `${id}@example.com` });
    await recordAudit(prisma, { actor: ann, action: "usage.freeReset", target: target("u1") });
    await recordAudit(prisma, { actor: bob, action: "access.grant", target: target("u2") });
    await recordAudit(prisma, {
      actor: ann,
      action: "role.create",
      target: { type: "role", id: "u1", label: "Role" },
    });

    const { entries, total } = await listAuditEntries({ userId: "u1" });

    expect(total).toBe(1);
    expect(entries).toEqual([
      expect.objectContaining({ action: "usage.freeReset", targetId: "u1" }),
    ]);
  });
});
