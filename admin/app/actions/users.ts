"use server";

import { badRequest, notFound } from "@/server/http/errors";
import type { Db } from "@/server/db";
import { addUserNote } from "@/server/modules/admin-users/notes";
import { GRANT_PLANS, grantAccess, revokeAccess, type GrantPlan } from "@/server/modules/grants";
import { adjustUsage, freeUsageReset } from "@/server/modules/usage/ledger";
import { formatCost } from "@admin/components/dashboard/format";
import { planName } from "@admin/components/users/format";
import { runAdminAction } from "@admin/server/actions";
import type { Admin } from "@admin/server/session";

const DAY_MS = 24 * 60 * 60 * 1000;

function shareText(amountMicroUsd: bigint, budgetMicroUsd: bigint) {
  const share = budgetMicroUsd > 0n ? (Number(amountMicroUsd) / Number(budgetMicroUsd)) * 100 : 0;
  return `${Math.round(share * 10) / 10}%`;
}

function grantPlanText(plan: string) {
  return plan === "UNLIMITED" ? "Unlimited" : planName(plan);
}

export type UsageDirection = "giveBack" | "charge";

async function userOf(db: Db, userId: string) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, emailVerified: true },
  });
  if (!user) throw notFound("User");
  return user;
}

function targetOf(user: { id: string; email: string }) {
  return { type: "user" as const, id: user.id, label: user.email };
}

function byUserId(admin: Admin) {
  return admin.root ? null : admin.id;
}

function endOfDay(value: string | null | undefined, now: Date) {
  if (!value) return null;
  const day = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== value) {
    throw badRequest("Choose a valid end date");
  }
  const endsAt = new Date(day.getTime() + DAY_MS);
  if (endsAt <= now) throw badRequest("The end date must be in the future");
  return endsAt;
}

export async function addNoteAction(userId: string, text: string) {
  return runAdminAction({ access: "users.notes", action: "users.note" }, async ({ admin, db }) => {
    const { note, email } = await addUserNote(db, {
      userId,
      author: { id: admin.id, email: admin.root ? null : admin.email, name: admin.name },
      text,
    });
    return { data: { id: note.id }, target: targetOf({ id: userId, email }) };
  });
}

export async function adjustUsageAction(
  userId: string,
  { direction, percent }: { direction: UsageDirection; percent: number },
  reason: string,
) {
  return runAdminAction(
    { access: "usage.adjust", action: "usage.adjust", reason },
    async ({ admin, db }) => {
      if (!Number.isFinite(percent) || percent <= 0 || percent > 100) {
        throw badRequest("Enter a share from 0.1 to 100%");
      }
      const user = await userOf(db, userId);
      const share = (direction === "charge" ? percent : -percent) / 100;
      const entry = await adjustUsage({ userId, share, reason, adminId: admin.id }, new Date(), db);
      const budget = entry.period.budgetMicroUsd;
      const amount = entry.amountMicroUsd < 0n ? -entry.amountMicroUsd : entry.amountMicroUsd;
      return {
        data: null,
        target: targetOf(user),
        details: {
          change: `${entry.amountMicroUsd < 0n ? "Gave back" : "Charged"} ${shareText(amount, budget)} (${formatCost(Number(amount))})`,
          usedAfter: `${shareText(entry.usedAfterMicroUsd, budget)} of the week`,
        },
      };
    },
  );
}

export async function freeResetAction(userId: string, reason: string) {
  return runAdminAction(
    { access: "usage.freeReset", action: "usage.freeReset", reason },
    async ({ admin, db }) => {
      const user = await userOf(db, userId);
      const entry = await freeUsageReset({ userId, reason, adminId: admin.id }, new Date(), db);
      return {
        data: null,
        target: targetOf(user),
        details: {
          cleared: `${shareText(-entry.amountMicroUsd, entry.period.budgetMicroUsd)} (${formatCost(Number(-entry.amountMicroUsd))})`,
        },
      };
    },
  );
}

export async function grantAccessAction(
  userId: string,
  { plan, endsOn }: { plan: GrantPlan; endsOn?: string | null },
  reason: string,
) {
  return runAdminAction(
    { access: "access.manage", action: "access.grant", reason },
    async ({ admin, db }) => {
      if (!(GRANT_PLANS as readonly string[]).includes(plan)) throw badRequest("Choose a plan");
      const now = new Date();
      const user = await userOf(db, userId);
      const result = await grantAccess(
        {
          email: user.email,
          plan,
          endsAt: endOfDay(endsOn, now),
          note: reason,
          byUserId: byUserId(admin),
        },
        now,
        db,
      );
      return {
        data: {
          replaced: result.replaced,
          paidSubscription: result.paidSubscription,
          emailVerified: user.emailVerified,
        },
        target: targetOf(user),
        details: {
          plan: grantPlanText(plan),
          until: endsOn || "No end",
          ...(result.replaced && { replaced: "The earlier free access" }),
        },
      };
    },
  );
}

export async function revokeAccessAction(userId: string, reason: string) {
  return runAdminAction(
    { access: "access.manage", action: "access.revoke", reason },
    async ({ admin, db }) => {
      const user = await userOf(db, userId);
      const grant = await revokeAccess(user.email, { byUserId: byUserId(admin) }, new Date(), db);
      return {
        data: null,
        target: targetOf(user),
        details: {
          plan: grantPlanText(grant.unlimited ? "UNLIMITED" : grant.planId),
          until: grant.endsAt
            ? new Date(grant.endsAt.getTime() - 1).toISOString().slice(0, 10)
            : "No end",
        },
      };
    },
  );
}
