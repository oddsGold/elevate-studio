import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { resetDatabase } from "@/test/db";
import { SERVICE_ACCOUNT } from "@/test/service-account";

const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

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
  adminEnv: { ADMIN_ROOT_TOTP_SECRET: RFC_SECRET },
}));

const root = await import("./root");
const { serviceAccountToken } = await import("@/server/service-account");

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("root admin codes", () => {
  it("matches the RFC 6238 test vector", () => {
    expect(root.totpAt(root.base32Decode(RFC_SECRET), 1)).toBe("287082");
  });

  it("accepts the current code once and refuses a replay", async () => {
    const now = Date.now();
    const code = root.totpAt(root.base32Decode(RFC_SECRET), Math.floor(now / 30_000));
    expect(await root.verifyRootCode(code, now)).toBe(true);
    expect(await root.verifyRootCode(code, now)).toBe(false);
  });

  it("refuses a wrong or malformed code", async () => {
    expect(await root.verifyRootCode("000000")).toBe(false);
    expect(await root.verifyRootCode("12345")).toBe(false);
  });
});

describe("root admin password and tokens", () => {
  it("checks the email and the password", async () => {
    expect(root.isRootEmail(` ${SERVICE_ACCOUNT.email.toUpperCase()} `)).toBe(true);
    expect(root.isRootEmail("someone@example.com")).toBe(false);
    expect(await root.checkRootPassword(SERVICE_ACCOUNT.password)).toBe(true);
    expect(await root.checkRootPassword("wrong-password")).toBe(false);
  });

  it("issues a session token that expires and cannot be forged", () => {
    const now = Date.now();
    const token = root.rootSessionToken(now);
    expect(root.rootFromToken(token, now)).toMatchObject({
      id: SERVICE_ACCOUNT.id,
      email: SERVICE_ACCOUNT.email,
    });
    expect(root.rootFromToken(token, now + (root.ROOT_SESSION_SECONDS + 1) * 1000)).toBeNull();
    expect(root.rootFromToken(`${token}x`, now)).toBeNull();
    expect(root.rootFromToken(root.rootPendingToken(now), now)).toBeNull();
    expect(root.isRootPending(token, now)).toBe(false);
  });

  it("does not accept the platform service account session", () => {
    const now = Date.now();
    expect(root.rootFromToken(serviceAccountToken(now), now)).toBeNull();
  });
});
