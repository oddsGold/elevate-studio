import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { auth } from "@/server/auth";
import { env } from "@/server/env";
import { getAccess } from "@/server/modules/access";
import { grantAccess, revokeAccess } from "@/server/modules/grants";
import { createUser, resetDatabase } from "@/test/db";
import {
  blockUser,
  changeEmail,
  confirmChangedEmail,
  createPasswordReset,
  isBlocked,
  markEmailVerified,
  resetAdminTwoFactor,
  signOutEverywhere,
  unblockUser,
} from ".";

vi.mock("@/server/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("@/server/env")>();
  return {
    env: new Proxy(env, {
      get: (target, key) => {
        if (key === "TURNSTILE_SITE_KEY" || key === "TURNSTILE_SECRET_KEY") return undefined;
        return Reflect.get(target, key);
      },
    }),
  };
});

vi.mock("@/server/mail", () => ({ sendEmail: vi.fn(async () => {}) }));

const PASSWORD = "correct-horse-battery";
const DAY_MS = 24 * 60 * 60 * 1000;

function post(path: string, body: unknown) {
  return auth.handler(
    new Request(`${env.BETTER_AUTH_URL}/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: env.BETTER_AUTH_URL },
      body: JSON.stringify(body),
    }),
  );
}

async function signUp(email: string) {
  const response = await post("/sign-up/email", { email, password: PASSWORD, name: "" });
  expect(response.status).toBe(200);
  return prisma.user.update({ where: { email }, data: { emailVerified: true } });
}

function addSession(userId: string) {
  return prisma.session.create({
    data: {
      id: crypto.randomUUID(),
      token: crypto.randomUUID(),
      userId,
      expiresAt: new Date(Date.now() + DAY_MS),
    },
  });
}

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("blocking", () => {
  it("blocks until the end date, signs the user out and refuses to sign in", async () => {
    const user = await signUp("blocked@example.com");
    await addSession(user.id);
    await addSession(user.id);
    const now = new Date();
    const until = new Date(now.getTime() + 3 * DAY_MS);

    const result = await blockUser(
      prisma,
      { userId: user.id, until, reason: "Chargebacks", byUserId: null },
      now,
    );

    expect(result).toMatchObject({ sessions: 2, replaced: false, paidSubscription: false });
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(saved).toMatchObject({ blockReason: "Chargebacks", blockedUntil: until });
    expect(isBlocked(saved, now)).toBe(true);
    expect(isBlocked(saved, new Date(until.getTime() + 1))).toBe(false);

    const response = await post("/sign-in/email", { email: user.email, password: PASSWORD });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "ACCOUNT_BLOCKED" });
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
  });

  it("sends a blocked user from a sign-in link to the sign-in page with the reason", async () => {
    const user = await signUp("link@example.com");
    await blockUser(prisma, { userId: user.id, until: null, reason: "Abuse", byUserId: null });
    expect((await post("/sign-in/magic-link", { email: user.email })).status).toBe(200);
    const { identifier } = await prisma.verification.findFirstOrThrow({
      where: { identifier: { startsWith: "magic-link:" } },
      orderBy: { createdAt: "desc" },
    });
    const token = identifier.slice("magic-link:".length);

    const response = await auth.handler(
      new Request(
        `${env.BETTER_AUTH_URL}/api/auth/magic-link/verify?token=${token}&callbackURL=%2F`,
      ),
    );

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      new URL("/login?error=ACCOUNT_BLOCKED", env.BETTER_AUTH_URL).href,
    );
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
  });

  it("stops new projects and uploads right away", async () => {
    const user = await createUser();
    await blockUser(prisma, { userId: user.id, until: null, reason: "Abuse", byUserId: null });

    await expect(getAccess(user.id)).rejects.toMatchObject({
      status: 403,
      details: { code: "ACCOUNT_BLOCKED" },
    });
  });

  it("lets the user sign in again after unblocking", async () => {
    const user = await signUp("back@example.com");
    await blockUser(prisma, { userId: user.id, until: null, reason: "Abuse", byUserId: null });

    await unblockUser(prisma, user.id);

    const saved = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(saved).toMatchObject({ blockedAt: null, blockedUntil: null, blockReason: null });
    const response = await post("/sign-in/email", { email: user.email, password: PASSWORD });
    expect(response.status).toBe(200);
    await expect(unblockUser(prisma, user.id)).rejects.toMatchObject({
      status: 409,
      details: { code: "NOT_BLOCKED" },
    });
  });

  it("refuses to block an admin or with a past end date", async () => {
    const user = await createUser();
    const admin = await prisma.user.update({
      where: { id: (await createUser()).id },
      data: { role: "ADMIN" },
    });

    await expect(
      blockUser(prisma, { userId: admin.id, until: null, reason: "No", byUserId: null }),
    ).rejects.toMatchObject({ status: 409, details: { code: "IS_ADMIN" } });
    await expect(
      blockUser(prisma, {
        userId: user.id,
        until: new Date(Date.now() - DAY_MS),
        reason: "Late",
        byUserId: null,
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(await prisma.user.count({ where: { blockedAt: { not: null } } })).toBe(0);
  });

  it("tells when a block replaces an earlier one", async () => {
    const user = await createUser();
    await blockUser(prisma, { userId: user.id, until: null, reason: "First", byUserId: null });

    const result = await blockUser(prisma, {
      userId: user.id,
      until: new Date(Date.now() + DAY_MS),
      reason: "Shorter",
      byUserId: null,
    });

    expect(result.replaced).toBe(true);
  });
});

describe("sessions and email", () => {
  it("signs the user out of every device", async () => {
    const user = await createUser();
    const other = await createUser();
    await addSession(user.id);
    await addSession(user.id);
    await addSession(other.id);

    const result = await signOutEverywhere(prisma, user.id);

    expect(result.sessions).toBe(2);
    expect(await prisma.session.count()).toBe(1);
  });

  it("marks the email as verified only once", async () => {
    const user = await prisma.user.update({
      where: { id: (await createUser()).id },
      data: { emailVerified: false },
    });

    await markEmailVerified(prisma, user.id);

    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerified).toBe(
      true,
    );
    await expect(markEmailVerified(prisma, user.id)).rejects.toMatchObject({ status: 409 });
  });
});

describe("password reset email", () => {
  it("gives a link that Better Auth accepts, even without a password before", async () => {
    const user = await createUser();
    await addSession(user.id);

    const { token } = await createPasswordReset(prisma, user.id);
    const response = await post("/reset-password", { token, newPassword: PASSWORD });

    expect(response.status).toBe(200);
    expect(
      await prisma.account.count({ where: { userId: user.id, providerId: "credential" } }),
    ).toBe(1);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
    const signIn = await post("/sign-in/email", { email: user.email, password: PASSWORD });
    expect(signIn.status).toBe(200);
  });
});

describe("changing the email", () => {
  it("changes the address, leaves it unverified and moves free access", async () => {
    const user = await createUser({ email: "old@example.com" });
    await grantAccess({ email: "old@example.com", plan: "PRO" });

    const result = await changeEmail(prisma, { userId: user.id, email: " New@Example.com " });

    expect(result).toMatchObject({
      previousEmail: "old@example.com",
      email: "new@example.com",
      accessMoved: true,
    });
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(saved).toMatchObject({ email: "new@example.com", emailVerified: false });
    expect(await prisma.accessGrant.findFirstOrThrow()).toMatchObject({ email: "new@example.com" });

    expect(await confirmChangedEmail(result.token)).toBe(true);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerified).toBe(
      true,
    );
    expect(await confirmChangedEmail(result.token)).toBe(false);
  });

  it("moves the history of ended free access without calling it moved access", async () => {
    const user = await createUser({ email: "past@example.com" });
    await grantAccess({ email: "past@example.com", plan: "PRO" });
    await revokeAccess("past@example.com");

    const result = await changeEmail(prisma, { userId: user.id, email: "now@example.com" });

    expect(result.accessMoved).toBe(false);
    expect(await prisma.accessGrant.findFirstOrThrow()).toMatchObject({ email: "now@example.com" });
  });

  it("refuses a taken, invalid or the same address", async () => {
    const user = await createUser({ email: "mine@example.com" });
    await createUser({ email: "taken@example.com" });

    await expect(
      changeEmail(prisma, { userId: user.id, email: "taken@example.com" }),
    ).rejects.toMatchObject({ status: 409, details: { code: "EMAIL_TAKEN" } });
    await expect(changeEmail(prisma, { userId: user.id, email: "nope" })).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      changeEmail(prisma, { userId: user.id, email: "MINE@example.com" }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("refuses when both addresses have free access", async () => {
    const user = await createUser({ email: "a@example.com" });
    await grantAccess({ email: "a@example.com", plan: "PRO" });
    await grantAccess({ email: "b@example.com", plan: "MAX" });

    await expect(
      changeEmail(prisma, { userId: user.id, email: "b@example.com" }),
    ).rejects.toMatchObject({ status: 409, details: { code: "GRANT_CONFLICT" } });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).email).toBe(
      "a@example.com",
    );
  });

  it("only the latest change link works and an old link expires", async () => {
    const user = await createUser({ email: "first@example.com" });
    const first = await changeEmail(prisma, { userId: user.id, email: "second@example.com" });
    const second = await changeEmail(prisma, { userId: user.id, email: "third@example.com" });

    expect(await confirmChangedEmail(first.token)).toBe(false);
    expect(await confirmChangedEmail(second.token, new Date(Date.now() + 2 * DAY_MS))).toBe(false);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerified).toBe(
      false,
    );
  });
});

describe("admin two-factor reset", () => {
  it("removes the authenticator and the admin sessions", async () => {
    const admin = await prisma.user.update({
      where: { id: (await createUser()).id },
      data: { role: "ADMIN", twoFactorEnabled: true },
    });
    await prisma.twoFactor.create({
      data: { id: crypto.randomUUID(), userId: admin.id, secret: "s", backupCodes: "c" },
    });
    await prisma.adminSession.create({
      data: {
        id: crypto.randomUUID(),
        token: crypto.randomUUID(),
        userId: admin.id,
        expiresAt: new Date(Date.now() + DAY_MS),
      },
    });

    const result = await resetAdminTwoFactor(prisma, admin.id);

    expect(result.sessions).toBe(1);
    expect(await prisma.twoFactor.count()).toBe(0);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).twoFactorEnabled,
    ).toBe(false);
    await expect(resetAdminTwoFactor(prisma, admin.id)).rejects.toMatchObject({ status: 409 });
  });

  it("refuses a user who isn't an admin", async () => {
    const user = await createUser();

    await expect(resetAdminTwoFactor(prisma, user.id)).rejects.toMatchObject({ status: 404 });
  });
});
