"use server";

import { ApiError, badRequest } from "@/server/http/errors";
import {
  blockUser,
  changeEmail,
  createPasswordReset,
  markEmailVerified,
  resetAdminTwoFactor,
  signOutEverywhere,
  unblockUser,
} from "@/server/modules/accounts";
import {
  sendEmailChangeConfirmation,
  sendEmailChangedNotice,
  sendPasswordResetEmail,
} from "@/server/modules/auth/emails";
import { runAdminAction } from "@admin/server/actions";
import { adminEnv } from "@admin/server/env";

const DAY_MS = 24 * 60 * 60 * 1000;

function platformUrl(path: string) {
  if (!adminEnv.PLATFORM_URL) throw new ApiError(503, "PLATFORM_URL is not set for the admin");
  return new URL(path, adminEnv.PLATFORM_URL).toString();
}

function targetOf(user: { id: string; email: string }) {
  return { type: "user" as const, id: user.id, label: user.email };
}

function blockEnd(value: string | null | undefined, now: Date) {
  if (!value) return null;
  const day = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== value) {
    throw badRequest("Choose a valid end date");
  }
  const until = new Date(day.getTime() + DAY_MS);
  if (until <= now) throw badRequest("The end date must be in the future");
  return until;
}

function sessionsText(count: number) {
  return count === 1 ? "1 device" : `${count} devices`;
}

export async function verifyEmailAction(userId: string, reason: string) {
  return runAdminAction(
    { access: "account.verifyEmail", action: "account.verifyEmail", reason },
    async ({ db }) => {
      const user = await markEmailVerified(db, userId);
      return { data: null, target: targetOf(user) };
    },
  );
}

export async function changeEmailAction(userId: string, email: string, reason: string) {
  return runAdminAction(
    { access: "account.changeEmail", action: "account.changeEmail", reason },
    async ({ db }) => {
      const confirmBase = platformUrl("/api/account/confirm-email");
      const result = await changeEmail(db, { userId, email });
      const url = new URL(confirmBase);
      url.searchParams.set("token", result.token);
      await sendEmailChangeConfirmation(result.email, url.toString());
      await sendEmailChangedNotice(result.previousEmail, result.email);
      return {
        data: { accessMoved: result.accessMoved },
        target: { type: "user" as const, id: userId, label: result.email },
        details: {
          email: { from: result.previousEmail, to: result.email },
          ...(result.accessMoved && { grants: "Moved to the new email" }),
        },
      };
    },
  );
}

export async function sendPasswordResetAction(userId: string, reason: string) {
  return runAdminAction(
    { access: "account.passwordReset", action: "account.passwordReset", reason },
    async ({ db }) => {
      const callback = encodeURIComponent("/reset-password");
      const base = platformUrl("/api/auth/reset-password/");
      const { user, token } = await createPasswordReset(db, userId);
      await sendPasswordResetEmail(user.email, `${base}${token}?callbackURL=${callback}`);
      return { data: null, target: targetOf(user), details: { email: user.email } };
    },
  );
}

export async function signOutEverywhereAction(userId: string, reason: string) {
  return runAdminAction(
    { access: "account.signOut", action: "account.signOut", reason },
    async ({ db }) => {
      const { user, sessions } = await signOutEverywhere(db, userId);
      return {
        data: { sessions },
        target: targetOf(user),
        details: { signedOut: sessionsText(sessions) },
      };
    },
  );
}

export async function blockAction(
  userId: string,
  { until }: { until?: string | null },
  reason: string,
) {
  return runAdminAction(
    { access: "account.block", action: "account.block", reason },
    async ({ admin, db }) => {
      const now = new Date();
      const result = await blockUser(
        db,
        {
          userId,
          until: blockEnd(until, now),
          reason,
          byUserId: admin.root ? null : admin.id,
        },
        now,
      );
      return {
        data: { sessions: result.sessions, paidSubscription: result.paidSubscription },
        target: targetOf(result.user),
        details: {
          until: until || "No end",
          signedOut: sessionsText(result.sessions),
          ...(result.replaced && { replaced: "The earlier block" }),
        },
      };
    },
  );
}

export async function unblockAction(userId: string, reason: string) {
  return runAdminAction(
    { access: "account.block", action: "account.unblock", reason },
    async ({ db }) => {
      const user = await unblockUser(db, userId);
      return { data: null, target: targetOf(user) };
    },
  );
}

export async function resetTwoFactorAction(userId: string, reason: string) {
  return runAdminAction(
    { access: "owner", action: "admin.resetTwoFactor", reason },
    async ({ admin, db }) => {
      if (!admin.root && admin.id === userId) {
        throw badRequest("Ask another owner to reset your two-factor authentication");
      }
      const { user, sessions } = await resetAdminTwoFactor(db, userId);
      return {
        data: null,
        target: targetOf(user),
        details: { signedOut: sessionsText(sessions) },
      };
    },
  );
}
