import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { verifyPassword } from "better-auth/crypto";
import { env } from "@/server/env";
import {
  SERVICE_ACCOUNT_COOKIE,
  SERVICE_ACCOUNT_SESSION_SECONDS,
} from "@/shared/constants/service-account";

export type ServiceAccount = { id: string; email: string; expiresAt: Date };

function config() {
  const {
    SERVICE_ACCOUNT_ID: id,
    SERVICE_ACCOUNT_EMAIL: email,
    SERVICE_ACCOUNT_PASSWORD_HASH: hash,
  } = env;
  return id && email && hash ? { id, email, hash } : null;
}

export function isServiceAccountEmail(email: string) {
  const serviceAccount = config();
  return Boolean(serviceAccount && serviceAccount.email === email.trim().toLowerCase());
}

export async function checkServiceAccountPassword(password: string) {
  const serviceAccount = config();
  if (!serviceAccount || !password) return false;
  return verifyPassword({ hash: serviceAccount.hash, password }).catch(() => false);
}

function signature(id: string, hash: string, expires: number) {
  return createHmac("sha256", env.BETTER_AUTH_SECRET)
    .update(`service-account:${id}:${hash}:${expires}`)
    .digest("base64url");
}

export function serviceAccountToken(now = Date.now()) {
  const serviceAccount = config();
  if (!serviceAccount) throw new Error("Service account is not configured");
  const expires = Math.floor(now / 1000) + SERVICE_ACCOUNT_SESSION_SECONDS;
  return `${expires}.${signature(serviceAccount.id, serviceAccount.hash, expires)}`;
}

export function serviceAccountFromToken(
  token: string | undefined | null,
  now = Date.now(),
): ServiceAccount | null {
  const serviceAccount = config();
  if (!serviceAccount || !token) return null;
  const [expiresText, given] = token.split(".");
  const expires = Number(expiresText);
  if (!Number.isInteger(expires) || !given || expires * 1000 <= now) return null;
  const expected = Buffer.from(signature(serviceAccount.id, serviceAccount.hash, expires));
  const actual = Buffer.from(given);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  return {
    id: serviceAccount.id,
    email: serviceAccount.email,
    expiresAt: new Date(expires * 1000),
  };
}

export function serviceAccountCookieOptions(maxAge = SERVICE_ACCOUNT_SESSION_SECONDS) {
  return {
    httpOnly: true,
    secure: env.BETTER_AUTH_URL.startsWith("https:"),
    sameSite: "lax" as const,
    path: "/",
    maxAge,
  };
}

export { SERVICE_ACCOUNT_COOKIE };
