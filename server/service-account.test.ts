import { describe, expect, it, vi } from "vitest";
import { SERVICE_ACCOUNT_SESSION_SECONDS } from "@/shared/constants/service-account";
import {
  checkServiceAccountPassword,
  isServiceAccountEmail,
  serviceAccountFromToken,
  serviceAccountToken,
} from "./service-account";

const config = vi.hoisted(() => ({ on: true }));

vi.mock("@/server/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("@/server/env")>();
  const { serviceAccountEnv } = await import("@/test/service-account");
  return {
    env: new Proxy(env, {
      get: (target, key) =>
        typeof key === "string" && key in serviceAccountEnv
          ? config.on
            ? serviceAccountEnv[key as keyof typeof serviceAccountEnv]
            : undefined
          : Reflect.get(target, key),
    }),
  };
});

const { SERVICE_ACCOUNT } = await import("@/test/service-account");

describe("service account", () => {
  it("recognises its email in any case", () => {
    expect(isServiceAccountEmail(" Root@Example.com ")).toBe(true);
    expect(isServiceAccountEmail("someone@example.com")).toBe(false);
  });

  it("checks the password against the hash", async () => {
    expect(await checkServiceAccountPassword(SERVICE_ACCOUNT.password)).toBe(true);
    expect(await checkServiceAccountPassword("wrong-password-123456")).toBe(false);
    expect(await checkServiceAccountPassword("")).toBe(false);
  });

  it("signs a token that lasts a day", () => {
    const now = Date.UTC(2026, 10, 13, 12);
    const token = serviceAccountToken(now);
    expect(serviceAccountFromToken(token, now)).toEqual({
      id: SERVICE_ACCOUNT.id,
      email: SERVICE_ACCOUNT.email,
      expiresAt: new Date(now + SERVICE_ACCOUNT_SESSION_SECONDS * 1000),
    });
    expect(serviceAccountFromToken(token, now + SERVICE_ACCOUNT_SESSION_SECONDS * 1000)).toBeNull();
  });

  it("refuses forged and broken tokens", () => {
    const now = Date.now();
    const [expires, signature] = serviceAccountToken(now).split(".");
    expect(serviceAccountFromToken(`${Number(expires) + 3600}.${signature}`, now)).toBeNull();
    expect(serviceAccountFromToken(`${expires}.${signature.slice(1)}x`, now)).toBeNull();
    expect(serviceAccountFromToken(`${expires}.`, now)).toBeNull();
    expect(serviceAccountFromToken("nonsense", now)).toBeNull();
    expect(serviceAccountFromToken(undefined, now)).toBeNull();
  });

  it("does nothing when it is not configured", async () => {
    config.on = false;
    try {
      expect(isServiceAccountEmail(SERVICE_ACCOUNT.email)).toBe(false);
      expect(await checkServiceAccountPassword(SERVICE_ACCOUNT.password)).toBe(false);
      expect(() => serviceAccountToken()).toThrow();
      expect(serviceAccountFromToken("1.x")).toBeNull();
    } finally {
      config.on = true;
    }
  });
});
