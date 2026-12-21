import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { createUser, resetDatabase } from "@/test/db";
import type { Admin } from "@admin/server/session";

const state = vi.hoisted(() => ({ admin: null as Admin | null, platformUrl: "" as string }));
const sendEmail = vi.hoisted(() =>
  vi.fn<(email: { to: string; text: string }) => Promise<void>>(async () => {}),
);

vi.mock("@/server/mail", () => ({ sendEmail }));

vi.mock("@admin/server/env", () => ({
  adminEnv: {
    get PLATFORM_URL() {
      return state.platformUrl || undefined;
    },
  },
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "user-agent": "Test browser" }),
}));

vi.mock("@admin/server/session", async () => {
  const can = (admin: Admin, access: string) =>
    access === "owner" ? admin.owner : (admin.permissions as string[]).includes(access);
  return { can, getAdmin: async () => state.admin };
});

const {
  blockAction,
  changeEmailAction,
  deleteAccountAction,
  resetTwoFactorAction,
  sendPasswordResetAction,
  signOutEverywhereAction,
  unblockAction,
  verifyEmailAction,
} = await import("./account");

const DAY_MS = 24 * 60 * 60 * 1000;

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
      "account.verifyEmail",
      "account.changeEmail",
      "account.passwordReset",
      "account.signOut",
      "account.block",
    ],
    ...overrides,
  };
}

const entries = () => prisma.adminAuditEntry.findMany({ orderBy: { createdAt: "asc" } });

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

function addAdminSession(userId: string) {
  return prisma.adminSession.create({
    data: {
      id: crypto.randomUUID(),
      token: crypto.randomUUID(),
      userId,
      expiresAt: new Date(Date.now() + DAY_MS),
    },
  });
}

function makeAdmin(userId: string) {
  return prisma.user.update({ where: { id: userId }, data: { role: "ADMIN" } });
}

function dayFromNow(days: number) {
  return new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
}

beforeEach(async () => {
  await resetDatabase();
  sendEmail.mockClear();
  state.platformUrl = "https://app.example.com";
  const me = await createUser({ email: "admin@example.com" });
  state.admin = admin(me.id);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("account actions", () => {
  it("blocks with an end date, logs it and unblocks", async () => {
    const user = await createUser();
    await addSession(user.id);

    const blocked = await blockAction(user.id, { until: dayFromNow(3) }, "Chargebacks");

    expect(blocked).toEqual({ ok: true, data: { sessions: 1, paidSubscription: false } });
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(saved).toMatchObject({ blockReason: "Chargebacks", blockedById: state.admin!.id });
    expect(saved.blockedUntil?.toISOString().slice(0, 10)).toBe(dayFromNow(4));

    expect(await unblockAction(user.id, "Paid back")).toEqual({ ok: true, data: null });
    expect(await entries()).toEqual([
      expect.objectContaining({
        action: "account.block",
        targetId: user.id,
        reason: "Chargebacks",
        details: { until: dayFromNow(3), signedOut: "1 device" },
      }),
      expect.objectContaining({ action: "account.unblock", reason: "Paid back" }),
    ]);
  });

  it("needs a reason and the permission", async () => {
    const user = await createUser();

    expect(await blockAction(user.id, {}, " ")).toMatchObject({ ok: false });
    state.admin = admin(state.admin!.id, { permissions: ["users.view"] });
    expect(await signOutEverywhereAction(user.id, "Lost phone")).toEqual({
      ok: false,
      error: "Your role doesn't allow this",
    });
    expect(await entries()).toEqual([]);
  });

  it("sends the password reset link to the platform", async () => {
    const user = await createUser({ email: "forgot@example.com" });

    expect(await sendPasswordResetAction(user.id, "Asked by chat")).toEqual({
      ok: true,
      data: null,
    });

    expect(sendEmail).toHaveBeenCalledTimes(1);
    const email = sendEmail.mock.calls[0][0];
    expect(email.to).toBe("forgot@example.com");
    expect(email.text).toMatch(
      /https:\/\/app\.example\.com\/api\/auth\/reset-password\/[\w-]+\?callbackURL=%2Freset-password/,
    );
    expect(await prisma.verification.count()).toBe(1);
  });

  it("does nothing without the platform address", async () => {
    const user = await createUser();
    state.platformUrl = "";

    expect(await sendPasswordResetAction(user.id, "Asked by chat")).toMatchObject({ ok: false });
    expect(await changeEmailAction(user.id, "new@example.com", "Typo")).toMatchObject({
      ok: false,
    });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(await prisma.verification.count()).toBe(0);
    expect(await entries()).toEqual([]);
  });

  it("changes the email, writes to both addresses and logs both", async () => {
    const user = await createUser({ email: "old@example.com" });

    expect(await changeEmailAction(user.id, "new@example.com", "Typo at sign-up")).toEqual({
      ok: true,
      data: { accessMoved: false, sessions: 0 },
    });

    expect(sendEmail.mock.calls.map(([email]) => email.to)).toEqual([
      "new@example.com",
      "old@example.com",
    ]);
    expect(sendEmail.mock.calls[0][0].text).toContain(
      "https://app.example.com/api/account/confirm-email?token=",
    );
    expect(await entries()).toEqual([
      expect.objectContaining({
        action: "account.changeEmail",
        targetLabel: "new@example.com",
        details: {
          email: { from: "old@example.com", to: "new@example.com" },
          signedOut: "0 devices",
        },
      }),
    ]);
  });

  it("signs the user out everywhere and drops reset links when the email changes", async () => {
    const user = await createUser({ email: "old@example.com" });
    const other = await createUser({ email: "other@example.com" });
    await addSession(user.id);
    await addSession(user.id);
    await addAdminSession(user.id);
    await addSession(other.id);
    expect(await sendPasswordResetAction(user.id, "Forgot password")).toMatchObject({ ok: true });
    expect(await sendPasswordResetAction(other.id, "Forgot password")).toMatchObject({ ok: true });

    expect(await changeEmailAction(user.id, "new@example.com", "Lost the old inbox")).toEqual({
      ok: true,
      data: { accessMoved: false, sessions: 3 },
    });

    expect(await prisma.session.findMany({ select: { userId: true } })).toEqual([
      { userId: other.id },
    ]);
    expect(await prisma.adminSession.count()).toBe(0);
    const links = await prisma.verification.findMany({ select: { identifier: true, value: true } });
    expect(links).toEqual(
      expect.arrayContaining([
        { identifier: expect.stringMatching(/^reset-password:/), value: other.id },
        { identifier: expect.stringMatching(/^admin-email-confirm:/), value: user.id },
      ]),
    );
    expect(links).toHaveLength(2);
    expect((await entries()).at(-1)?.details).toMatchObject({ signedOut: "3 devices" });
  });

  it("leaves the email, password and sessions of admins to owners", async () => {
    const other = await makeAdmin((await createUser({ email: "boss@example.com" })).id);
    await prisma.user.update({ where: { id: other.id }, data: { emailVerified: false } });
    await addSession(other.id);
    await addAdminSession(other.id);
    const refused = { ok: false, error: "Only an owner can do this to an admin" };

    expect(await verifyEmailAction(other.id, "Checked")).toEqual(refused);
    expect(await changeEmailAction(other.id, "mine@example.com", "Takeover")).toEqual(refused);
    expect(await sendPasswordResetAction(other.id, "Takeover")).toEqual(refused);
    expect(await signOutEverywhereAction(other.id, "Takeover")).toEqual(refused);

    expect(await prisma.user.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({
      email: "boss@example.com",
      emailVerified: false,
    });
    expect(await prisma.session.count()).toBe(1);
    expect(await prisma.adminSession.count()).toBe(1);
    expect(await prisma.verification.count()).toBe(0);
    expect(await entries()).toEqual([]);
    expect(sendEmail).not.toHaveBeenCalled();

    state.admin = admin(state.admin!.id, { owner: true, roleName: "Owner" });
    expect(await signOutEverywhereAction(other.id, "Lost laptop")).toEqual({
      ok: true,
      data: { sessions: 1 },
    });
    expect(await changeEmailAction(other.id, "boss@new.example.com", "New domain")).toEqual({
      ok: true,
      data: { accessMoved: false, sessions: 1 },
    });
    expect((await entries()).map((entry) => entry.action)).toEqual([
      "account.signOut",
      "account.changeEmail",
    ]);
  });

  it("keeps the old email when the email can't be sent", async () => {
    const user = await createUser({ email: "old@example.com" });
    sendEmail.mockRejectedValueOnce(new Error("Resend is down"));

    expect(await changeEmailAction(user.id, "new@example.com", "Typo")).toMatchObject({
      ok: false,
    });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).email).toBe(
      "old@example.com",
    );
    expect(await entries()).toEqual([]);
  });

  it("marks the email as verified and signs out everywhere", async () => {
    const user = await prisma.user.update({
      where: { id: (await createUser()).id },
      data: { emailVerified: false },
    });
    await addSession(user.id);
    await addSession(user.id);

    expect(await verifyEmailAction(user.id, "Checked by video call")).toMatchObject({ ok: true });
    expect(await signOutEverywhereAction(user.id, "Lost laptop")).toEqual({
      ok: true,
      data: { sessions: 2 },
    });
    expect((await entries()).map((entry) => [entry.action, entry.details])).toEqual([
      ["account.verifyEmail", null],
      ["account.signOut", { signedOut: "2 devices" }],
    ]);
  });
});

describe("admin two-factor reset", () => {
  async function adminWithTwoFactor() {
    const user = await prisma.user.update({
      where: { id: (await createUser()).id },
      data: { role: "ADMIN", twoFactorEnabled: true },
    });
    await prisma.twoFactor.create({
      data: { id: crypto.randomUUID(), userId: user.id, secret: "s", backupCodes: "c" },
    });
    return user;
  }

  it("is for owners only and never for yourself", async () => {
    const other = await adminWithTwoFactor();

    expect(await resetTwoFactorAction(other.id, "Lost phone")).toMatchObject({ ok: false });
    state.admin = admin(state.admin!.id, { owner: true });
    expect(await resetTwoFactorAction(state.admin.id, "Lost phone")).toMatchObject({ ok: false });

    expect(await resetTwoFactorAction(other.id, "Lost phone and codes")).toEqual({
      ok: true,
      data: null,
    });
    expect(await prisma.twoFactor.count()).toBe(0);
    expect(await entries()).toEqual([
      expect.objectContaining({
        action: "admin.resetTwoFactor",
        targetId: other.id,
        reason: "Lost phone and codes",
      }),
    ]);
  });
});

describe("deleting an account", () => {
  it("deletes it, logs what was removed and emails the user", async () => {
    const user = await createUser({ email: "gone@example.com", storageUsedBytes: 2_500_000n });
    await prisma.accessGrant.create({ data: { email: user.email, planId: "PRO" } });
    state.admin = admin(state.admin!.id, { permissions: ["users.view", "account.delete"] });

    const result = await deleteAccountAction(
      user.id,
      { email: " Gone@example.com " },
      "GDPR request",
    );

    expect(result).toEqual({ ok: true, data: { email: "gone@example.com" } });
    expect(await prisma.user.findUnique({ where: { id: user.id } })).toBeNull();
    expect(await entries()).toEqual([
      expect.objectContaining({
        action: "account.delete",
        targetId: user.id,
        targetLabel: "gone@example.com",
        reason: "GDPR request",
        details: { files: 0, freed: "3 MB", grants: "Taken away" },
      }),
    ]);
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "gone@example.com",
        subject: "Your ElevateStudio account was deleted",
      }),
    );
  });

  it("needs the permission, a reason and the typed email", async () => {
    const user = await createUser();

    expect(await deleteAccountAction(user.id, { email: user.email }, "GDPR request")).toEqual({
      ok: false,
      error: "Your role doesn't allow this",
    });
    state.admin = admin(state.admin!.id, { permissions: ["users.view", "account.delete"] });
    expect(await deleteAccountAction(user.id, { email: user.email }, " ")).toMatchObject({
      ok: false,
    });
    expect(await deleteAccountAction(user.id, { email: "other@example.com" }, "GDPR")).toEqual({
      ok: false,
      error: "Type the user's email to confirm",
    });

    expect(await prisma.user.findUnique({ where: { id: user.id } })).not.toBeNull();
    expect(await entries()).toEqual([]);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("refuses admins", async () => {
    const other = await prisma.user.update({
      where: { id: (await createUser()).id },
      data: { role: "ADMIN" },
    });
    state.admin = admin(state.admin!.id, { permissions: ["users.view", "account.delete"] });

    expect(await deleteAccountAction(other.id, { email: other.email }, "Test")).toEqual({
      ok: false,
      error: "Remove this person from the admins first",
    });
    expect(await prisma.user.findUnique({ where: { id: other.id } })).not.toBeNull();
  });
});
