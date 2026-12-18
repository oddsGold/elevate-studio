import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { getSwitches, setSwitch } from "@/server/modules/system";
import { resetDatabase } from "@/test/db";
import { auth } from "./auth";
import { env } from "./env";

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

function post(path: string, body: unknown) {
  return auth.handler(
    new Request(`${env.BETTER_AUTH_URL}/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: env.BETTER_AUTH_URL },
      body: JSON.stringify(body),
    }),
  );
}

const signUp = (email: string) => post("/sign-up/email", { email, password: PASSWORD, name: "" });

beforeEach(async () => {
  await resetDatabase();
  await getSwitches({ fresh: true });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("closed sign-up", () => {
  it("refuses new accounts and lets existing people sign in", async () => {
    expect((await signUp("early@example.com")).status).toBe(200);
    await prisma.user.update({
      where: { email: "early@example.com" },
      data: { emailVerified: true },
    });
    await setSwitch(prisma, { key: "SIGNUP_CLOSED", on: true, byUserId: null });

    const refused = await signUp("late@example.com");
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: "SIGNUP_CLOSED" });
    expect(await prisma.user.count({ where: { email: "late@example.com" } })).toBe(0);

    const signIn = await post("/sign-in/email", { email: "early@example.com", password: PASSWORD });
    expect(signIn.status).toBe(200);
  });

  it("refuses accounts made through Google or Apple too", async () => {
    await setSwitch(prisma, { key: "SIGNUP_CLOSED", on: true, byUserId: null });
    const { internalAdapter } = await auth.$context;

    await expect(
      internalAdapter.createUser(
        { email: "google@example.com", name: "G", emailVerified: true },
        { method: "oauth" },
      ),
    ).rejects.toMatchObject({ body: { code: "SIGNUP_CLOSED" } });
    expect(await prisma.user.count()).toBe(0);
  });

  it("works again once sign-up is opened", async () => {
    await setSwitch(prisma, { key: "SIGNUP_CLOSED", on: true, byUserId: null });
    await setSwitch(prisma, { key: "SIGNUP_CLOSED", on: false, byUserId: null });
    expect((await signUp("back@example.com")).status).toBe(200);
  });
});
