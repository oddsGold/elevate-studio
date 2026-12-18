import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { captcha, magicLink } from "better-auth/plugins";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import { BLOCKED_MESSAGE, isBlocked } from "@/server/modules/accounts";
import { requestLocation } from "@/server/modules/auth/location";
import { getSwitches, SIGNUP_CLOSED_MESSAGE } from "@/server/modules/system";
import {
  checkServiceAccountPassword,
  isServiceAccountEmail,
  SERVICE_ACCOUNT_COOKIE,
  serviceAccountCookieOptions,
  serviceAccountToken,
} from "@/server/service-account";
const HOUR = 60 * 60;
const DAY = 24 * HOUR;

const emails = () => import("@/server/modules/auth/emails");

const google =
  env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
    ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }
    : undefined;

const apple =
  env.APPLE_CLIENT_ID && env.APPLE_CLIENT_SECRET
    ? {
        clientId: env.APPLE_CLIENT_ID,
        clientSecret: env.APPLE_CLIENT_SECRET,
        appBundleIdentifier: env.APPLE_APP_BUNDLE_IDENTIFIER,
      }
    : undefined;

const turnstile = env.TURNSTILE_SECRET_KEY
  ? captcha({
      provider: "cloudflare-turnstile",
      secretKey: env.TURNSTILE_SECRET_KEY,
      endpoints: [
        "/sign-up/email",
        "/sign-in/email",
        "/sign-in/magic-link",
        "/request-password-reset",
      ],
    })
  : undefined;

export const captchaSiteKey = env.TURNSTILE_SITE_KEY;

export const enabledSocialProviders = {
  google: Boolean(google),
  apple: Boolean(apple),
};

export const auth = betterAuth({
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  trustedOrigins: apple ? ["https://appleid.apple.com"] : [],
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
    requireEmailVerification: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
    resetPasswordTokenExpiresIn: HOUR,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) =>
      (await emails()).sendPasswordResetEmail(user.email, url),
    onPasswordReset: async ({ user }) => {
      await prisma.adminSession.deleteMany({ where: { userId: user.id } });
    },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/sign-in/email") {
        if (!isServiceAccountEmail(String(ctx.body?.email ?? ""))) return;
        if (!(await checkServiceAccountPassword(String(ctx.body?.password ?? "")))) {
          throw new APIError("UNAUTHORIZED", {
            code: "INVALID_EMAIL_OR_PASSWORD",
            message: "Invalid email or password",
          });
        }
        ctx.setCookie(SERVICE_ACCOUNT_COOKIE, serviceAccountToken(), serviceAccountCookieOptions());
        return ctx.json({ redirect: false, token: null });
      }
      if (ctx.path !== "/sign-up/email") return;
      if ((await getSwitches()).signupClosed) {
        throw new APIError("FORBIDDEN", { code: "SIGNUP_CLOSED", message: SIGNUP_CLOSED_MESSAGE });
      }
      const email = String(ctx.body?.email ?? "").toLowerCase();
      const existing =
        isServiceAccountEmail(email) ||
        (await prisma.user.findUnique({ where: { email }, select: { id: true } }));
      if (existing) {
        throw new APIError("UNPROCESSABLE_ENTITY", {
          code: "USER_ALREADY_EXISTS",
          message: "User already exists",
        });
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/sign-out") {
        ctx.setCookie(SERVICE_ACCOUNT_COOKIE, "", serviceAccountCookieOptions(0));
      }
    }),
  },
  databaseHooks: {
    user: {
      create: {
        before: async (user, ctx) => {
          if (isServiceAccountEmail(user.email)) return false;
          if (!(await getSwitches()).signupClosed) return;
          if (ctx?.request?.method === "GET") {
            throw ctx.redirect(new URL("/login?error=SIGNUP_CLOSED", ctx.context.baseURL).href);
          }
          throw new APIError("FORBIDDEN", {
            code: "SIGNUP_CLOSED",
            message: SIGNUP_CLOSED_MESSAGE,
          });
        },
      },
    },
    session: {
      create: {
        before: async (session, ctx) => {
          const user = await prisma.user.findUnique({
            where: { id: session.userId },
            select: { blockedAt: true, blockedUntil: true },
          });
          if (user && isBlocked(user)) {
            if (ctx?.request?.method === "GET") {
              throw ctx.redirect(new URL("/login?error=ACCOUNT_BLOCKED", ctx.context.baseURL).href);
            }
            throw new APIError("FORBIDDEN", { code: "ACCOUNT_BLOCKED", message: BLOCKED_MESSAGE });
          }
          return {
            data: { ...session, ...requestLocation(ctx?.headers ?? ctx?.request?.headers) },
          };
        },
        after: async (session) => {
          await prisma.user.update({
            where: { id: session.userId },
            data: { lastSignInAt: session.createdAt },
          });
        },
      },
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    sendOnSignIn: true,
    autoSignInAfterVerification: true,
    expiresIn: DAY,
    sendVerificationEmail: async ({ user, url }) =>
      (await emails()).sendVerificationEmail(user.email, url),
  },
  rateLimit: {
    storage: "database",
    customRules: {
      "/sign-up/email": { window: 10 * 60, max: 5 },
      "/sign-in/email": { window: 10 * 60, max: 5 },
    },
  },
  session: {
    additionalFields: {
      city: { type: "string", required: false, input: false },
      country: { type: "string", required: false, input: false },
    },
    expiresIn: 30 * DAY,
    updateAge: DAY,
    cookieCache: { enabled: true, maxAge: 5 * 60 },
  },
  account: {
    encryptOAuthTokens: true,
    accountLinking: {
      enabled: true,
      trustedProviders: ["google", "apple"],
    },
  },
  socialProviders: {
    ...(google && { google }),
    ...(apple && { apple }),
  },
  plugins: [
    ...(turnstile ? [turnstile] : []),
    magicLink({
      expiresIn: 15 * 60,
      disableSignUp: true,
      sendMagicLink: async ({ email, url }, ctx) => {
        const sending = emails().then((module) => module.sendMagicLinkEmail(email, url));
        await (ctx ? ctx.context.runInBackgroundOrAwait(sending) : sending);
      },
    }),
    nextCookies(),
  ],
});

export type Session = typeof auth.$Infer.Session;
