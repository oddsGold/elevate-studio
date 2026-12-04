import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { ApiError } from "@/server/http/errors";
import { createUser, resetDatabase } from "@/test/db";
import { grantAdmin, listAdmins, revokeAdmin } from ".";

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("admin role", () => {
  it("makes an existing account an admin, by email in any case", async () => {
    const user = await createUser({ email: "owner@example.com" });
    expect(await grantAdmin(" Owner@Example.com ")).toMatchObject({ alreadyAdmin: false });
    expect(await prisma.user.findUnique({ where: { id: user.id } })).toMatchObject({
      role: "ADMIN",
    });
    expect(await grantAdmin("owner@example.com")).toMatchObject({ alreadyAdmin: true });
  });

  it("refuses an email without an account", async () => {
    await expect(grantAdmin("nobody@example.com")).rejects.toBeInstanceOf(ApiError);
    await expect(grantAdmin("not-an-email")).rejects.toBeInstanceOf(ApiError);
  });

  it("takes the role away and signs the person out of the admin only", async () => {
    const user = await createUser({ email: "owner@example.com" });
    await grantAdmin(user.email);
    const session = {
      token: crypto.randomUUID(),
      userId: user.id,
      expiresAt: new Date(Date.now() + 60_000),
    };
    await prisma.adminSession.create({ data: { id: crypto.randomUUID(), ...session } });
    await prisma.session.create({
      data: { id: crypto.randomUUID(), ...session, token: crypto.randomUUID() },
    });

    expect(await revokeAdmin(user.email)).toMatchObject({ wasAdmin: true });
    expect(await prisma.user.findUnique({ where: { id: user.id } })).toMatchObject({
      role: "USER",
    });
    expect(await prisma.adminSession.count()).toBe(0);
    expect(await prisma.session.count()).toBe(1);
  });

  it("lists only admins", async () => {
    await createUser({ email: "user@example.com" });
    const admin = await createUser({ email: "owner@example.com" });
    await grantAdmin(admin.email);
    expect((await listAdmins()).map(({ email }) => email)).toEqual(["owner@example.com"]);
  });

  it("tells whether the account has a password", async () => {
    const google = await createUser({ email: "google@example.com" });
    await prisma.account.create({
      data: { id: crypto.randomUUID(), accountId: "g-1", providerId: "google", userId: google.id },
    });
    expect(await grantAdmin(google.email)).toMatchObject({ hasPassword: false });

    await prisma.account.create({
      data: {
        id: crypto.randomUUID(),
        accountId: google.id,
        providerId: "credential",
        userId: google.id,
        password: "hash",
      },
    });
    expect(await grantAdmin(google.email)).toMatchObject({ hasPassword: true });
    expect(await listAdmins()).toMatchObject([{ email: google.email, hasPassword: true }]);
  });
});
