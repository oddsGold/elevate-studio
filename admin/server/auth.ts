import "server-only";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import { ADMIN_COOKIE_PREFIX } from "@admin/lib/auth-cookies";
import { sendAdminPasswordResetEmail } from "@admin/server/emails";
import {
  checkRootPassword,
  isRootEmail,
  isRootPending,
  ROOT_COOKIE,
  ROOT_PENDING_COOKIE,
  ROOT_PENDING_SECONDS,
  ROOT_SESSION_SECONDS,
  rootCookieOptions,
  rootPendingToken,
  rootSessionToken,
  verifyRootCode,
} from "@admin/server/root";

export const ADMIN_SESSION_SECONDS = 12 * 60 * 60;
const ROOT_MAX_CODE_ATTEMPTS = 5;
const HOUR = 60 * 60;

const RESET_RESPONSE = {
  status: true,
  message: "If this email exists in our system, check your email for the reset link",
};

function invalidCredentials() {
  return new APIError("UNAUTHORIZED", {
    code: "INVALID_EMAIL_OR_PASSWORD",
    message: "Invalid email or password",
  });
}

function invalidCode() {
  return new APIError("UNAUTHORIZED", { code: "INVALID_CODE", message: "Invalid code" });
}

async function isAdminEmail(email: string) {
  const user = await prisma.user.findUnique({
    where: { email },
    select: { role: true, emailVerified: true },
  });
  return Boolean(user && user.role === "ADMIN" && user.emailVerified);
}

async function rootCodeAttempt(pending: string) {
  const identifier = `admin-root-attempts:${pending}`;
  const failures = await prisma.verification.count({ where: { identifier } });
  return {
    exhausted: failures >= ROOT_MAX_CODE_ATTEMPTS,
    recordFailure: () =>
      prisma.verification.create({
        data: {
          id: crypto.randomUUID(),
          identifier,
          value: "failed",
          expiresAt: new Date(Date.now() + ROOT_PENDING_SECONDS * 1000),
        },
      }),
  };
}

export const auth = betterAuth({
  appName: "ElevateStudio Admin",
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  user: {
    additionalFields: {
      role: {
        type: ["USER", "ADMIN"],
        defaultValue: "USER",
        input: false,
      },
    },
  },
  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
    resetPasswordTokenExpiresIn: HOUR,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => sendAdminPasswordResetEmail(user.email, url),
    onPasswordReset: async ({ user }) => {
      await prisma.session.deleteMany({ where: { userId: user.id } });
    },
  },
  session: {
    modelName: "adminSession",
    expiresIn: ADMIN_SESSION_SECONDS,
    disableSessionRefresh: true,
  },
  advanced: { cookiePrefix: ADMIN_COOKIE_PREFIX },
  disabledPaths: [
    "/sign-up/email",
    "/sign-in/social",
    "/callback/:id",
    "/link-social",
    "/unlink-account",
    "/get-access-token",
    "/refresh-token",
    "/account-info",
    "/change-email",
    "/change-password",
    "/update-user",
    "/delete-user",
    "/delete-user/callback",
    "/send-verification-email",
    "/verify-email",
    "/two-factor/disable",
    "/two-factor/send-otp",
    "/two-factor/verify-otp",
  ],
  rateLimit: {
    storage: "database",
    customRules: {
      "/sign-in/email": { window: 10 * 60, max: 5 },
      "/request-password-reset": { window: 10 * 60, max: 3 },
    },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/sign-in/email") {
        const email = String(ctx.body?.email ?? "")
          .trim()
          .toLowerCase();
        if (isRootEmail(email)) {
          if (!(await checkRootPassword(String(ctx.body?.password ?? "")))) {
            throw invalidCredentials();
          }
          ctx.setCookie(
            ROOT_PENDING_COOKIE,
            rootPendingToken(),
            rootCookieOptions(ROOT_PENDING_SECONDS),
          );
          return ctx.json({ twoFactorRedirect: true, twoFactorMethods: ["totp"] });
        }
        if (!(await isAdminEmail(email))) throw invalidCredentials();
        return;
      }

      if (ctx.path === "/two-factor/verify-totp") {
        const pending = ctx.getCookie(ROOT_PENDING_COOKIE);
        if (!isRootPending(pending)) {
          return { context: { body: { ...ctx.body, trustDevice: false } } };
        }
        const attempt = await rootCodeAttempt(pending!);
        if (attempt.exhausted) {
          ctx.setCookie(ROOT_PENDING_COOKIE, "", rootCookieOptions(0));
          throw new APIError("BAD_REQUEST", {
            code: "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE",
            message: "Too many attempts",
          });
        }
        if (!(await verifyRootCode(String(ctx.body?.code ?? "")))) {
          await attempt.recordFailure();
          throw invalidCode();
        }
        ctx.setCookie(ROOT_PENDING_COOKIE, "", rootCookieOptions(0));
        ctx.setCookie(ROOT_COOKIE, rootSessionToken(), rootCookieOptions(ROOT_SESSION_SECONDS));
        return ctx.json({ token: null });
      }

      if (ctx.path === "/two-factor/verify-backup-code") {
        return { context: { body: { ...ctx.body, trustDevice: false } } };
      }

      if (ctx.path === "/request-password-reset") {
        const email = String(ctx.body?.email ?? "")
          .trim()
          .toLowerCase();
        if (!(await isAdminEmail(email))) return ctx.json(RESET_RESPONSE);
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/sign-out") {
        ctx.setCookie(ROOT_COOKIE, "", rootCookieOptions(0));
        ctx.setCookie(ROOT_PENDING_COOKIE, "", rootCookieOptions(0));
      }
    }),
  },
  plugins: [
    twoFactor({
      issuer: "ElevateStudio Admin",
      twoFactorTable: "twoFactor",
      trustDeviceMaxAge: 1,
      backupCodeOptions: { amount: 10, length: 10 },
    }),
    nextCookies(),
  ],
});

export type AdminAuthSession = typeof auth.$Infer.Session;
