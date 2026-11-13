import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { SERVICE_ACCOUNT_COOKIE } from "@/shared/constants/service-account";
import { resetDatabase } from "@/test/db";
import { auth } from "./auth";
import { env } from "./env";
import { serviceAccountFromToken } from "./service-account";

vi.mock("@/server/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("@/server/env")>();
  const { serviceAccountEnv } = await import("@/test/service-account");
  return {
    env: new Proxy(env, {
      get: (target, key) => {
        if (typeof key === "string" && key in serviceAccountEnv) {
          return serviceAccountEnv[key as keyof typeof serviceAccountEnv];
        }
        if (key === "TURNSTILE_SITE_KEY" || key === "TURNSTILE_SECRET_KEY") return undefined;
        return Reflect.get(target, key);
      },
    }),
  };
});

const { SERVICE_ACCOUNT } = await import("@/test/service-account");

function post(path: string, body: unknown = {}) {
  return auth.handler(
    new Request(`${env.BETTER_AUTH_URL}/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: env.BETTER_AUTH_URL },
      body: JSON.stringify(body),
    }),
  );
}

function cookieFrom(response: Response) {
  const header = response.headers.get("set-cookie") ?? "";
  const match = header.match(
    new RegExp(`${SERVICE_ACCOUNT_COOKIE.replace(".", "\\.")}=([^;]*)([^,]*)`),
  );
  return match ? { value: match[1], attributes: match[2] } : null;
}

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("service account sign-in", () => {
  it("signs in with the password from the environment without touching the database", async () => {
    const response = await post("/sign-in/email", {
      email: "Root@Example.com",
      password: SERVICE_ACCOUNT.password,
    });

    expect(response.status).toBe(200);
    const cookie = cookieFrom(response);
    expect(serviceAccountFromToken(cookie?.value)?.id).toBe(SERVICE_ACCOUNT.id);
    expect(cookie?.attributes).toMatch(/HttpOnly/i);
    expect(response.headers.get("set-cookie")).not.toMatch(/session_token=/);
    expect(await prisma.user.count()).toBe(0);
    expect(await prisma.session.count()).toBe(0);
  });

  it("refuses a wrong password like any other sign-in", async () => {
    const response = await post("/sign-in/email", {
      email: SERVICE_ACCOUNT.email,
      password: "wrong-password-123456",
    });

    expect(response.status).toBe(401);
    expect((await response.json()).code).toBe("INVALID_EMAIL_OR_PASSWORD");
    expect(cookieFrom(response)).toBeNull();
  });

  it("does not let anyone sign up with the service account email", async () => {
    const response = await post("/sign-up/email", {
      email: SERVICE_ACCOUNT.email,
      password: "another-password-123",
      name: "",
    });

    expect(response.status).toBe(422);
    expect((await response.json()).code).toBe("USER_ALREADY_EXISTS");
    expect(await prisma.user.count()).toBe(0);
  });

  it("does not create an account for the service account email from another provider", async () => {
    const context = await auth.$context;
    await context.internalAdapter
      .createUser(
        { email: SERVICE_ACCOUNT.email, name: "", emailVerified: true },
        { method: "oauth", oauth: { providerId: "google" } },
      )
      .catch(() => null);
    expect(await prisma.user.count()).toBe(0);
  });

  it("clears the service account cookie on sign-out", async () => {
    const response = await post("/sign-out");

    expect(response.status).toBe(200);
    expect(cookieFrom(response)).toMatchObject({ value: "" });
    expect(cookieFrom(response)?.attributes).toMatch(/Max-Age=0/i);
  });
});
