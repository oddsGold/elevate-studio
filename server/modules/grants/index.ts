import "server-only";
import { z } from "zod";
import { inTransaction, prisma, type Db } from "@/server/db";
import type { AccessGrant, Prisma } from "@/server/generated/prisma/client";
import { badRequest, conflict, notFound } from "@/server/http/errors";
import { PLAN_IDS, type PlanId } from "@/shared/constants/plans";

export const GRANT_PLANS = [...PLAN_IDS, "UNLIMITED"] as const;

export type GrantPlan = (typeof GRANT_PLANS)[number];

export type GrantState = "ACTIVE" | "ENDED" | "REVOKED";

export type GrantInput = {
  email: string;
  plan: GrantPlan;
  endsAt?: Date | null;
  note?: string | null;
  byUserId?: string | null;
};

const UNLIMITED_PLAN: PlanId = "MAX";
const PAID_STATUSES = ["TRIALING", "ACTIVE", "PAST_DUE"] as const;

const emailSchema = z.email().toLowerCase();
const planSchema = z.enum(GRANT_PLANS);

function emailOf(email: string) {
  const parsed = emailSchema.safeParse(email.trim());
  if (!parsed.success) throw badRequest("Invalid email");
  return parsed.data;
}

function activeWhere(now: Date): Prisma.AccessGrantWhereInput {
  return {
    revokedAt: null,
    startsAt: { lte: now },
    OR: [{ endsAt: null }, { endsAt: { gt: now } }],
  };
}

export function grantStateOf(
  grant: Pick<AccessGrant, "revokedAt" | "endsAt">,
  now = new Date(),
): GrantState {
  if (grant.revokedAt) return "REVOKED";
  if (grant.endsAt && grant.endsAt <= now) return "ENDED";
  return "ACTIVE";
}

export function grantPlanOf(grant: Pick<AccessGrant, "planId" | "unlimited">): GrantPlan {
  return grant.unlimited ? "UNLIMITED" : (grant.planId as PlanId);
}

export function activeGrant(email: string, now = new Date()) {
  return prisma.accessGrant.findFirst({
    where: { email: email.toLowerCase(), ...activeWhere(now) },
    orderBy: { startsAt: "desc" },
  });
}

async function paidSubscriptionOf(email: string, db: Db) {
  const user = await db.user.findUnique({
    where: { email },
    select: { id: true, subscription: { select: { status: true } } },
  });
  return {
    userId: user?.id ?? null,
    paidSubscription: PAID_STATUSES.some((status) => status === user?.subscription?.status),
  };
}

export async function grantAccess(input: GrantInput, now = new Date(), db: Db = prisma) {
  const email = emailOf(input.email);
  const plan = planSchema.parse(input.plan);
  if (input.endsAt && input.endsAt <= now) throw badRequest("End date must be in the future");
  const unlimited = plan === "UNLIMITED";

  const { grant, replaced } = await inTransaction(db, async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`access_grant:${email}`}))`;
    const { count } = await tx.accessGrant.updateMany({
      where: { email, ...activeWhere(now) },
      data: { revokedAt: now, revokedById: input.byUserId ?? null },
    });
    const grant = await tx.accessGrant.create({
      data: {
        email,
        planId: unlimited ? UNLIMITED_PLAN : plan,
        unlimited,
        note: input.note?.trim() || null,
        startsAt: now,
        endsAt: input.endsAt ?? null,
        createdById: input.byUserId ?? null,
      },
    });
    return { grant, replaced: count > 0 };
  });

  return { grant, replaced, ...(await paidSubscriptionOf(email, db)) };
}

export async function revokeAccess(
  email: string,
  { byUserId = null }: { byUserId?: string | null } = {},
  now = new Date(),
  db: Db = prisma,
) {
  const address = emailOf(email);
  const revoked = await db.accessGrant.updateManyAndReturn({
    where: { email: address, ...activeWhere(now) },
    data: { revokedAt: now, revokedById: byUserId },
  });
  if (revoked.length === 0) throw notFound("Access grant");
  return revoked[0];
}

export async function revokeEmailAccess(
  db: Db,
  email: string,
  { byUserId = null }: { byUserId?: string | null } = {},
  now = new Date(),
) {
  const { count } = await db.accessGrant.updateMany({
    where: {
      email: emailOf(email),
      revokedAt: null,
      OR: [{ endsAt: null }, { endsAt: { gt: now } }],
    },
    data: { revokedAt: now, revokedById: byUserId },
  });
  return count;
}

export async function moveGrants(
  tx: Prisma.TransactionClient,
  { from, to }: { from: string; to: string },
  now = new Date(),
) {
  const source = emailOf(from);
  const target = emailOf(to);
  for (const email of [source, target].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`access_grant:${email}`}))`;
  }
  const [sourceActive, targetActive] = await Promise.all([
    tx.accessGrant.count({ where: { email: source, ...activeWhere(now) } }),
    tx.accessGrant.count({ where: { email: target, ...activeWhere(now) } }),
  ]);
  if (sourceActive > 0 && targetActive > 0) {
    throw conflict("The new email already has free access. Take one of them away first", {
      code: "GRANT_CONFLICT",
    });
  }
  await tx.accessGrant.updateMany({ where: { email: source }, data: { email: target } });
  return { activeMoved: sourceActive > 0 };
}

export async function listGrants({ now = new Date() }: { now?: Date } = {}) {
  const grants = await prisma.accessGrant.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    include: {
      createdBy: { select: { email: true } },
      revokedBy: { select: { email: true } },
    },
  });
  const emails = [...new Set(grants.map((grant) => grant.email))];
  const users = await prisma.user.findMany({
    where: { email: { in: emails } },
    select: { id: true, email: true, subscription: { select: { status: true } } },
  });
  const byEmail = new Map(users.map((user) => [user.email, user]));

  return grants.map((grant) => {
    const user = byEmail.get(grant.email);
    return {
      id: grant.id,
      email: grant.email,
      plan: grantPlanOf(grant),
      state: grantStateOf(grant, now),
      note: grant.note,
      startsAt: grant.startsAt,
      endsAt: grant.endsAt,
      revokedAt: grant.revokedAt,
      createdBy: grant.createdBy?.email ?? null,
      revokedBy: grant.revokedBy?.email ?? null,
      userId: user?.id ?? null,
      paidSubscription: PAID_STATUSES.some((status) => status === user?.subscription?.status),
    };
  });
}
