import "server-only";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { inTransaction, prisma, type Db } from "@/server/db";
import { ApiError, badRequest, conflict, notFound } from "@/server/http/errors";
import { moveGrants } from "@/server/modules/grants";
import { isServiceAccountEmail } from "@/server/service-account";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const PASSWORD_RESET_TTL_MS = HOUR_MS;
export const EMAIL_CONFIRM_TTL_MS = DAY_MS;
export const BLOCKED_MESSAGE = "This account is blocked. Contact support.";

const EMAIL_CONFIRM_PREFIX = "admin-email-confirm:";
const PASSWORD_RESET_PREFIX = "reset-password:";
const PAID_STATUSES = ["TRIALING", "ACTIVE", "PAST_DUE"] as const;

const emailSchema = z.email().toLowerCase();

export type BlockState = { blockedAt: Date | null; blockedUntil: Date | null };

export function isBlocked(user: BlockState, now = new Date()) {
  if (!user.blockedAt) return false;
  return !user.blockedUntil || user.blockedUntil > now;
}

export function accountBlocked() {
  return new ApiError(403, BLOCKED_MESSAGE, { code: "ACCOUNT_BLOCKED" });
}

export async function assertNotBlocked(userId: string, now = new Date()) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { blockedAt: true, blockedUntil: true },
  });
  if (user && isBlocked(user, now)) throw accountBlocked();
}

function token() {
  return randomBytes(24).toString("base64url");
}

async function accountOf(db: Db, userId: string) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      emailVerified: true,
      role: true,
      blockedAt: true,
      blockedUntil: true,
      subscription: { select: { status: true } },
    },
  });
  if (!user) throw notFound("User");
  return user;
}

export async function markEmailVerified(db: Db, userId: string) {
  const user = await accountOf(db, userId);
  if (user.emailVerified) throw conflict("The email is already verified");
  await db.user.update({ where: { id: userId }, data: { emailVerified: true } });
  return user;
}

export async function signOutEverywhere(db: Db, userId: string) {
  const user = await accountOf(db, userId);
  const { count } = await db.session.deleteMany({ where: { userId } });
  return { user, sessions: count };
}

export async function createPasswordReset(db: Db, userId: string, now = new Date()) {
  const user = await accountOf(db, userId);
  const value = token();
  await db.verification.create({
    data: {
      id: token(),
      identifier: `${PASSWORD_RESET_PREFIX}${value}`,
      value: user.id,
      expiresAt: new Date(now.getTime() + PASSWORD_RESET_TTL_MS),
    },
  });
  return { user, token: value };
}

export async function changeEmail(
  db: Db,
  { userId, email }: { userId: string; email: string },
  now = new Date(),
) {
  const parsed = emailSchema.safeParse(email.trim());
  if (!parsed.success) throw badRequest("Enter a valid email");
  const next = parsed.data;

  return inTransaction(db, async (tx) => {
    const user = await accountOf(tx, userId);
    if (next === user.email) throw badRequest("This is already the user's email");
    if (isServiceAccountEmail(next)) throw conflict("This email is taken", { code: "EMAIL_TAKEN" });
    const taken = await tx.user.findUnique({ where: { email: next }, select: { id: true } });
    if (taken) throw conflict("This email is taken", { code: "EMAIL_TAKEN" });

    await tx.user.update({ where: { id: userId }, data: { email: next, emailVerified: false } });
    const { activeMoved } = await moveGrants(tx, { from: user.email, to: next }, now);
    await tx.verification.deleteMany({
      where: {
        value: userId,
        OR: [
          { identifier: { startsWith: EMAIL_CONFIRM_PREFIX } },
          { identifier: { startsWith: PASSWORD_RESET_PREFIX } },
        ],
      },
    });
    const platform = await tx.session.deleteMany({ where: { userId } });
    const admin = await tx.adminSession.deleteMany({ where: { userId } });
    const value = token();
    await tx.verification.create({
      data: {
        id: token(),
        identifier: `${EMAIL_CONFIRM_PREFIX}${value}`,
        value: userId,
        expiresAt: new Date(now.getTime() + EMAIL_CONFIRM_TTL_MS),
      },
    });
    return {
      previousEmail: user.email,
      email: next,
      accessMoved: activeMoved,
      sessions: platform.count + admin.count,
      token: value,
    };
  });
}

export async function confirmChangedEmail(value: string, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    const [verification] = await tx.verification.findMany({
      where: { identifier: `${EMAIL_CONFIRM_PREFIX}${value}` },
      take: 1,
    });
    if (!verification) return false;
    await tx.verification.delete({ where: { id: verification.id } });
    if (verification.expiresAt <= now) return false;
    const { count } = await tx.user.updateMany({
      where: { id: verification.value },
      data: { emailVerified: true },
    });
    return count > 0;
  });
}

export async function blockUser(
  db: Db,
  {
    userId,
    until,
    reason,
    byUserId,
  }: { userId: string; until: Date | null; reason: string; byUserId: string | null },
  now = new Date(),
) {
  const user = await accountOf(db, userId);
  if (user.role === "ADMIN") {
    throw conflict("Remove this person from the admins first", { code: "IS_ADMIN" });
  }
  if (until && until <= now) throw badRequest("The end date must be in the future");
  const replaced = isBlocked(user, now);
  await db.user.update({
    where: { id: userId },
    data: { blockedAt: now, blockedUntil: until, blockReason: reason, blockedById: byUserId },
  });
  const { count } = await db.session.deleteMany({ where: { userId } });
  return {
    user,
    replaced,
    sessions: count,
    paidSubscription: PAID_STATUSES.some((status) => status === user.subscription?.status),
  };
}

export async function unblockUser(db: Db, userId: string, now = new Date()) {
  const user = await accountOf(db, userId);
  if (!isBlocked(user, now)) throw conflict("The account isn't blocked", { code: "NOT_BLOCKED" });
  await db.user.update({
    where: { id: userId },
    data: { blockedAt: null, blockedUntil: null, blockReason: null, blockedById: null },
  });
  return user;
}

export async function resetAdminTwoFactor(db: Db, userId: string) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, role: true, twoFactorEnabled: true },
  });
  if (!user || user.role !== "ADMIN") throw notFound("Admin");
  if (!user.twoFactorEnabled) {
    throw conflict("Two-factor authentication isn't set up yet", { code: "NO_TWO_FACTOR" });
  }
  await db.twoFactor.deleteMany({ where: { userId } });
  await db.user.update({ where: { id: userId }, data: { twoFactorEnabled: false } });
  const { count } = await db.adminSession.deleteMany({ where: { userId } });
  return { user, sessions: count };
}
