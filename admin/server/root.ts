import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { verifyPassword } from "better-auth/crypto";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import { adminEnv } from "@admin/server/env";

export { ROOT_COOKIE, ROOT_PENDING_COOKIE } from "@admin/lib/auth-cookies";
export const ROOT_SESSION_SECONDS = 12 * 60 * 60;
export const ROOT_PENDING_SECONDS = 10 * 60;

const TOTP_PERIOD = 30;
const TOTP_DIGITS = 6;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export type RootAdmin = { id: string; email: string; expiresAt: Date };

function config() {
  const {
    SERVICE_ACCOUNT_ID: id,
    SERVICE_ACCOUNT_EMAIL: email,
    SERVICE_ACCOUNT_PASSWORD_HASH: hash,
  } = env;
  const totpSecret = adminEnv.ADMIN_ROOT_TOTP_SECRET;
  return id && email && hash && totpSecret ? { id, email, hash, totpSecret } : null;
}

export function isRootEmail(email: string) {
  const root = config();
  return Boolean(root && root.email === email.trim().toLowerCase());
}

export async function checkRootPassword(password: string) {
  const root = config();
  if (!root || !password) return false;
  return verifyPassword({ hash: root.hash, password }).catch(() => false);
}

export function base32Decode(text: string) {
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of text.replace(/=+$/, "").toUpperCase()) {
    const index = BASE32.indexOf(char);
    if (index === -1) throw new Error("Invalid base32 character");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function totpAt(secret: Buffer, counter: number) {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", secret).update(message).digest();
  const offset = digest[digest.length - 1] & 15;
  const code = (digest.readUInt32BE(offset) & 0x7fffffff) % 10 ** TOTP_DIGITS;
  return code.toString().padStart(TOTP_DIGITS, "0");
}

export function matchingCounter(secret: Buffer, code: string, now = Date.now()) {
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(now / 1000 / TOTP_PERIOD);
  for (const counter of [current - 1, current, current + 1]) {
    const expected = Buffer.from(totpAt(secret, counter));
    if (timingSafeEqual(expected, Buffer.from(code))) return counter;
  }
  return null;
}

export async function verifyRootCode(code: string, now = Date.now()) {
  const root = config();
  if (!root) return false;
  const counter = matchingCounter(base32Decode(root.totpSecret), code, now);
  if (counter === null) return false;
  const identifier = `admin-root-totp:${counter}`;
  const used = await prisma.verification.findFirst({ where: { identifier }, select: { id: true } });
  if (used) return false;
  await prisma.verification.create({
    data: {
      id: crypto.randomUUID(),
      identifier,
      value: root.id,
      expiresAt: new Date(now + 3 * TOTP_PERIOD * 1000),
    },
  });
  return true;
}

function signature(kind: string, expires: number) {
  const root = config();
  if (!root) throw new Error("Root admin is not configured");
  return createHmac("sha256", env.BETTER_AUTH_SECRET)
    .update(`admin-root:${kind}:${root.id}:${root.hash}:${root.totpSecret}:${expires}`)
    .digest("base64url");
}

function token(kind: string, seconds: number, now: number) {
  const expires = Math.floor(now / 1000) + seconds;
  return `${expires}.${signature(kind, expires)}`;
}

function expiresFrom(kind: string, value: string | undefined | null, now: number) {
  if (!config() || !value) return null;
  const [expiresText, given] = value.split(".");
  const expires = Number(expiresText);
  if (!Number.isInteger(expires) || !given || expires * 1000 <= now) return null;
  const expected = Buffer.from(signature(kind, expires));
  const actual = Buffer.from(given);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  return new Date(expires * 1000);
}

export function rootPendingToken(now = Date.now()) {
  return token("pending", ROOT_PENDING_SECONDS, now);
}

export function isRootPending(value: string | undefined | null, now = Date.now()) {
  return expiresFrom("pending", value, now) !== null;
}

export function rootSessionToken(now = Date.now()) {
  return token("session", ROOT_SESSION_SECONDS, now);
}

export function rootFromToken(
  value: string | undefined | null,
  now = Date.now(),
): RootAdmin | null {
  const root = config();
  const expiresAt = expiresFrom("session", value, now);
  if (!root || !expiresAt) return null;
  return { id: root.id, email: root.email, expiresAt };
}

export function rootCookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    secure: env.BETTER_AUTH_URL.startsWith("https:"),
    sameSite: "lax" as const,
    path: "/",
    maxAge,
  };
}
