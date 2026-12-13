import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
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

const EMAIL = "traveller@example.com";
const PASSWORD = "correct-horse-battery";

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return auth.handler(
    new Request(`${env.BETTER_AUTH_URL}/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: env.BETTER_AUTH_URL, ...headers },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(async () => {
  await resetDatabase();
  const signUp = await post("/sign-up/email", { email: EMAIL, password: PASSWORD, name: "" });
  expect(signUp.status).toBe(200);
  await prisma.user.update({ where: { email: EMAIL }, data: { emailVerified: true } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("sign-in location", () => {
  it("keeps the city and country of the sign-in on the session and the time on the user", async () => {
    const response = await post(
      "/sign-in/email",
      { email: EMAIL, password: PASSWORD },
      {
        "x-forwarded-for": "198.51.100.4",
        "x-vercel-ip-city": "Kyiv",
        "x-vercel-ip-country": "UA",
      },
    );

    expect(response.status).toBe(200);
    const session = await prisma.session.findFirstOrThrow({ orderBy: { createdAt: "desc" } });
    expect(session).toMatchObject({ city: "Kyiv", country: "UA" });
    const user = await prisma.user.findUniqueOrThrow({ where: { email: EMAIL } });
    expect(user.lastSignInAt).toEqual(session.createdAt);
  });

  it("signs in without a location when the headers are missing", async () => {
    const response = await post("/sign-in/email", { email: EMAIL, password: PASSWORD });

    expect(response.status).toBe(200);
    const session = await prisma.session.findFirstOrThrow({ orderBy: { createdAt: "desc" } });
    expect(session).toMatchObject({ city: null, country: null });
  });
});
