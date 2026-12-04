import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hashPassword } from "better-auth/crypto";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import { createUser, resetDatabase } from "@/test/db";
import { SERVICE_ACCOUNT } from "@/test/service-account";

const ROOT_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const PASSWORD = "a-good-password-1";

const mail = vi.hoisted(() => ({ sent: [] as { to: string; text: string }[] }));

vi.mock("@/server/mail", () => ({
  sendEmail: async (email: { to: string; text: string }) => {
    mail.sent.push(email);
  },
}));

vi.mock("@/server/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("@/server/env")>();
  const { serviceAccountEnv } = await import("@/test/service-account");
  return {
    env: new Proxy(env, {
      get: (target, key) =>
        typeof key === "string" && key in serviceAccountEnv
          ? serviceAccountEnv[key as keyof typeof serviceAccountEnv]
          : Reflect.get(target, key),
    }),
  };
});

vi.mock("@admin/server/env", () => ({
  adminEnv: { ADMIN_ROOT_TOTP_SECRET: ROOT_SECRET },
}));

const { auth } = await import("./auth");
const root = await import("./root");

function post(path: string, body: unknown = {}, cookie = "") {
  return auth.handler(
    new Request(`${env.BETTER_AUTH_URL}/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: env.BETTER_AUTH_URL,
        ...(cookie && { cookie }),
      },
      body: JSON.stringify(body),
    }),
  );
}

function cookies(response: Response) {
  return Object.fromEntries(
    response.headers.getSetCookie().map((line) => {
      const [pair] = line.split(";");
      const index = pair.indexOf("=");
      return [pair.slice(0, index), pair.slice(index + 1)];
    }),
  );
}

async function createUserWithPassword(role: "USER" | "ADMIN") {
  const user = await createUser();
  await prisma.user.update({ where: { id: user.id }, data: { role } });
  await prisma.account.create({
    data: {
      id: crypto.randomUUID(),
      accountId: user.id,
      providerId: "credential",
      userId: user.id,
      password: await hashPassword(PASSWORD),
    },
  });
  return user;
}

function currentRootCode() {
  return root.totpAt(root.base32Decode(ROOT_SECRET), Math.floor(Date.now() / 30_000));
}

beforeEach(async () => {
  await resetDatabase();
  mail.sent.length = 0;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("admin sign-in", () => {
  it("refuses a user who is not an admin with the usual error", async () => {
    const user = await createUserWithPassword("USER");
    const response = await post("/sign-in/email", { email: user.email, password: PASSWORD });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "INVALID_EMAIL_OR_PASSWORD" });
    expect(await prisma.adminSession.count()).toBe(0);
  });

  it("refuses an unknown email with the same error", async () => {
    const response = await post("/sign-in/email", {
      email: "nobody@example.com",
      password: PASSWORD,
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "INVALID_EMAIL_OR_PASSWORD" });
  });

  it("signs an admin in into the admin session table only", async () => {
    const user = await createUserWithPassword("ADMIN");
    const response = await post("/sign-in/email", { email: user.email, password: PASSWORD });
    expect(response.status).toBe(200);
    expect(Object.keys(cookies(response))).toContain("elevate-admin.session_token");
    expect(await prisma.adminSession.count({ where: { userId: user.id } })).toBe(1);
    expect(await prisma.session.count()).toBe(0);
  });

  it("does not offer sign-up", async () => {
    const response = await post("/sign-up/email", {
      email: "new@example.com",
      password: PASSWORD,
      name: "New",
    });
    expect(response.status).toBe(404);
  });

  it("asks an admin with two-factor for the code", async () => {
    const user = await createUserWithPassword("ADMIN");
    await prisma.user.update({ where: { id: user.id }, data: { twoFactorEnabled: true } });
    await prisma.twoFactor.create({
      data: { id: crypto.randomUUID(), userId: user.id, secret: "x", backupCodes: "x" },
    });
    const response = await post("/sign-in/email", { email: user.email, password: PASSWORD });
    expect(await response.json()).toMatchObject({ twoFactorRedirect: true });
    expect(await prisma.adminSession.count()).toBe(0);
  });
});

describe("superadmin sign-in", () => {
  it("needs the password and then the code", async () => {
    const signIn = await post("/sign-in/email", {
      email: SERVICE_ACCOUNT.email,
      password: SERVICE_ACCOUNT.password,
    });
    expect(await signIn.json()).toMatchObject({ twoFactorRedirect: true });
    const pending = cookies(signIn)[root.ROOT_PENDING_COOKIE];
    expect(root.isRootPending(pending)).toBe(true);

    const verify = await post(
      "/two-factor/verify-totp",
      { code: currentRootCode() },
      `${root.ROOT_PENDING_COOKIE}=${pending}`,
    );
    expect(verify.status).toBe(200);
    expect(root.rootFromToken(cookies(verify)[root.ROOT_COOKIE])).toMatchObject({
      id: SERVICE_ACCOUNT.id,
    });
  });

  it("refuses a wrong password", async () => {
    const response = await post("/sign-in/email", {
      email: SERVICE_ACCOUNT.email,
      password: "wrong-password",
    });
    expect(response.status).toBe(401);
    expect(cookies(response)[root.ROOT_PENDING_COOKIE]).toBeUndefined();
  });

  it("stops after five wrong codes", async () => {
    const pending = root.rootPendingToken();
    const cookie = `${root.ROOT_PENDING_COOKIE}=${pending}`;
    for (let attempt = 0; attempt < 5; attempt++) {
      const response = await post("/two-factor/verify-totp", { code: "000000" }, cookie);
      expect(await response.json()).toMatchObject({ code: "INVALID_CODE" });
    }
    const blocked = await post("/two-factor/verify-totp", { code: currentRootCode() }, cookie);
    expect(await blocked.json()).toMatchObject({ code: "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE" });
    expect(cookies(blocked)[root.ROOT_COOKIE]).toBeUndefined();
  });
});

describe("admin password reset", () => {
  it("sends nothing to a user who is not an admin", async () => {
    const user = await createUserWithPassword("USER");
    const response = await post("/request-password-reset", {
      email: user.email,
      redirectTo: "/reset-password",
    });
    expect(response.status).toBe(200);
    expect(mail.sent).toHaveLength(0);
  });

  it("resets an admin password and signs out of the admin panel and the platform", async () => {
    const user = await createUserWithPassword("ADMIN");
    await post("/sign-in/email", { email: user.email, password: PASSWORD });
    await prisma.session.create({
      data: {
        id: crypto.randomUUID(),
        token: crypto.randomUUID(),
        userId: user.id,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    await post("/request-password-reset", { email: user.email, redirectTo: "/reset-password" });
    expect(mail.sent).toHaveLength(1);
    const token = mail.sent[0].text.match(/reset-password\/([^?\s]+)/)?.[1];
    expect(token).toBeTruthy();

    const reset = await post("/reset-password", { newPassword: "a-new-password-2", token });
    expect(reset.status).toBe(200);
    expect(await prisma.adminSession.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
  });
});
