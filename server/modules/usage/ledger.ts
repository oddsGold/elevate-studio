import "server-only";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import type { Prisma, UsagePeriod } from "@/server/generated/prisma/client";
import { conflict, notFound, paymentRequired } from "@/server/http/errors";
import { BILLING, usageChargeMicroUsd, type UsageKind } from "@/shared/constants/plans";
import { billingOwnerOf, currentUsagePeriod } from "./period";

type Tx = Prisma.TransactionClient;

export type UsageReservation = {
  userId: string;
  kind: UsageKind;
  costMicroUsd: number;
  ttlMs: number;
  projectId?: string;
  jobId?: string;
};

export type UsageSettlement = {
  costMicroUsd: number;
  units?: Prisma.InputJsonValue;
};

export type UsageAdjustment = {
  userId: string;
  amountMicroUsd: number;
  reason: string;
  adminId: string;
};

const STALE_WEEKS_PER_SWEEP = 500;

function assertCost(costMicroUsd: number) {
  if (!Number.isSafeInteger(costMicroUsd) || costMicroUsd < 0) {
    throw new RangeError(`Invalid usage cost: ${costMicroUsd}`);
  }
}

export function usageLimitFor(
  period: Pick<UsagePeriod, "budgetMicroUsd" | "containerReserveMicroUsd">,
  kind: UsageKind,
) {
  const reserveKinds: readonly UsageKind[] = BILLING.containerReserveKinds;
  return reserveKinds.includes(kind)
    ? period.budgetMicroUsd
    : period.budgetMicroUsd - period.containerReserveMicroUsd;
}

async function usagePeriodOf(userId: string, now: Date) {
  const owner = await billingOwnerOf(userId, now);
  const { subscription } = owner;
  const period = await currentUsagePeriod(owner, now);
  if (period) return { period, unlimited: Boolean(subscription?.unlimited) };
  if (subscription?.status === "PAST_DUE") {
    throw paymentRequired("Payment is overdue", { code: "PAYMENT_OVERDUE" });
  }
  throw paymentRequired("Subscription required", { code: "SUBSCRIPTION_REQUIRED" });
}

async function lockPeriodsForReserve(tx: Tx, userId: string, periodId: string, now: Date) {
  await tx.$queryRaw`
    SELECT "id" FROM "usage_period"
    WHERE "id" = ${periodId}
      OR "id" IN (
        SELECT "periodId" FROM "usage_hold"
        WHERE "userId" = ${userId} AND "status" = 'RESERVED' AND "expiresAt" <= ${now}
      )
    ORDER BY "id"
    FOR UPDATE
  `;
}

async function lockPeriod(tx: Tx, periodId: string) {
  await tx.$queryRaw`SELECT "id" FROM "usage_period" WHERE "id" = ${periodId} FOR UPDATE`;
}

async function expireHolds(tx: Tx, owner: { userId: string } | { periodId: string }, now: Date) {
  const expired = await tx.usageHold.updateManyAndReturn({
    where: { ...owner, status: "RESERVED", expiresAt: { lte: now } },
    data: { status: "EXPIRED" },
    select: { periodId: true, amountMicroUsd: true },
  });
  const heldByPeriod = new Map<string, bigint>();
  for (const { periodId, amountMicroUsd } of expired) {
    heldByPeriod.set(periodId, (heldByPeriod.get(periodId) ?? 0n) + amountMicroUsd);
  }
  for (const [periodId, amount] of heldByPeriod) {
    await tx.usagePeriod.update({
      where: { id: periodId },
      data: { heldMicroUsd: { decrement: amount } },
    });
  }
  return expired.length;
}

async function holdPeriodId(holdId: string) {
  const hold = await prisma.usageHold.findUnique({
    where: { id: holdId },
    select: { periodId: true },
  });
  if (!hold) throw notFound("Usage hold");
  return hold.periodId;
}

export async function reserveUsage(reservation: UsageReservation, now = new Date()) {
  const { userId, kind, costMicroUsd, ttlMs, projectId, jobId } = reservation;
  assertCost(costMicroUsd);
  const {
    period: { id: periodId },
    unlimited,
  } = await usagePeriodOf(userId, now);
  const amountMicroUsd = BigInt(usageChargeMicroUsd(kind, costMicroUsd));

  return prisma.$transaction(async (tx) => {
    await lockPeriodsForReserve(tx, userId, periodId, now);
    await expireHolds(tx, { userId }, now);
    const period = await tx.usagePeriod.findUniqueOrThrow({ where: { id: periodId } });
    if (
      env.BILLING_ENABLED &&
      !unlimited &&
      period.usedMicroUsd + period.heldMicroUsd >= usageLimitFor(period, kind)
    ) {
      throw paymentRequired("Weekly usage limit reached", { code: "USAGE_LIMIT_REACHED" });
    }
    await tx.usagePeriod.update({
      where: { id: periodId },
      data: { heldMicroUsd: { increment: amountMicroUsd } },
    });
    return tx.usageHold.create({
      data: {
        userId,
        periodId,
        projectId,
        jobId,
        kind,
        amountMicroUsd,
        expiresAt: new Date(now.getTime() + ttlMs),
      },
    });
  });
}

export async function settleUsage(holdId: string, settlement: UsageSettlement) {
  const { costMicroUsd, units } = settlement;
  assertCost(costMicroUsd);
  const periodId = await holdPeriodId(holdId);

  return prisma.$transaction(async (tx) => {
    await lockPeriod(tx, periodId);
    const hold = await tx.usageHold.findUniqueOrThrow({
      where: { id: holdId },
      include: { entry: true },
    });
    if (hold.entry) return hold.entry;
    if (hold.status === "RELEASED") {
      throw conflict("Usage hold was released", { code: "USAGE_HOLD_RELEASED" });
    }

    const amountMicroUsd = BigInt(usageChargeMicroUsd(hold.kind, costMicroUsd));
    const period = await tx.usagePeriod.update({
      where: { id: periodId },
      data: {
        usedMicroUsd: { increment: amountMicroUsd },
        heldMicroUsd: { decrement: hold.status === "RESERVED" ? hold.amountMicroUsd : 0n },
      },
    });
    await tx.usageHold.update({ where: { id: holdId }, data: { status: "SETTLED" } });
    return tx.usageEntry.create({
      data: {
        userId: hold.userId,
        periodId,
        holdId,
        projectId: hold.projectId,
        jobId: hold.jobId,
        type: "DEBIT",
        kind: hold.kind,
        amountMicroUsd,
        costMicroUsd: BigInt(costMicroUsd),
        usedAfterMicroUsd: period.usedMicroUsd,
        units,
      },
    });
  });
}

export async function releaseUsage(holdId: string) {
  const periodId = await holdPeriodId(holdId);

  return prisma.$transaction(async (tx) => {
    await lockPeriod(tx, periodId);
    const hold = await tx.usageHold.findUniqueOrThrow({ where: { id: holdId } });
    if (hold.status !== "RESERVED") return hold;
    await tx.usagePeriod.update({
      where: { id: periodId },
      data: { heldMicroUsd: { decrement: hold.amountMicroUsd } },
    });
    return tx.usageHold.update({ where: { id: holdId }, data: { status: "RELEASED" } });
  });
}

export async function expireStaleHolds(now = new Date()) {
  const weeks = await prisma.usageHold.findMany({
    where: { status: "RESERVED", expiresAt: { lte: now } },
    distinct: ["periodId"],
    select: { periodId: true },
    take: STALE_WEEKS_PER_SWEEP,
  });
  let expired = 0;
  for (const { periodId } of weeks) {
    expired += await prisma.$transaction(async (tx) => {
      await lockPeriod(tx, periodId);
      return expireHolds(tx, { periodId }, now);
    });
  }
  return { expired, weeks: weeks.length };
}

export async function applyUsageReset(resetId: string, periodId: string, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    await lockPeriod(tx, periodId);
    await tx.$queryRaw`SELECT "id" FROM "usage_reset" WHERE "id" = ${resetId} FOR UPDATE`;
    const reset = await tx.usageReset.findUniqueOrThrow({ where: { id: resetId } });
    if (reset.status !== "PAID" || (reset.expiresAt && reset.expiresAt <= now)) return false;

    const { usedMicroUsd } = await tx.usagePeriod.findUniqueOrThrow({ where: { id: periodId } });
    const totals = await tx.usageEntry.groupBy({
      by: ["type", "kind"],
      where: { periodId, type: { in: ["DEBIT", "ADJUSTMENT"] } },
      _sum: { amountMicroUsd: true },
    });
    const before: Record<string, string> = {};
    for (const { type, kind, _sum } of totals) {
      const key = type === "DEBIT" && kind ? kind : "ADJUSTMENT";
      before[key] = String(BigInt(before[key] ?? 0) + (_sum.amountMicroUsd ?? 0n));
    }
    await tx.usagePeriod.update({
      where: { id: periodId },
      data: { usedMicroUsd: 0n, lastResetAt: now },
    });
    await tx.usageEntry.create({
      data: {
        userId: reset.userId,
        periodId,
        type: "RESET",
        amountMicroUsd: -usedMicroUsd,
        usedAfterMicroUsd: 0n,
        units: { resetId, paymentId: reset.providerPaymentId, before },
      },
    });
    await tx.usageReset.update({
      where: { id: resetId },
      data: { status: "APPLIED", appliedAt: now, periodId },
    });
    return true;
  });
}

export async function adjustUsage(adjustment: UsageAdjustment, now = new Date()) {
  const { userId, amountMicroUsd, adminId } = adjustment;
  const reason = adjustment.reason.trim();
  if (!Number.isSafeInteger(amountMicroUsd) || amountMicroUsd === 0) {
    throw new RangeError(`Invalid usage adjustment: ${amountMicroUsd}`);
  }
  if (!reason || !adminId) throw new RangeError("A usage adjustment needs a reason and an admin");
  const {
    period: { id: periodId },
  } = await usagePeriodOf(userId, now);

  return prisma.$transaction(async (tx) => {
    await lockPeriod(tx, periodId);
    const { usedMicroUsd } = await tx.usagePeriod.findUniqueOrThrow({ where: { id: periodId } });
    const requested = BigInt(amountMicroUsd);
    const applied = requested < -usedMicroUsd ? -usedMicroUsd : requested;
    if (applied === 0n) {
      throw conflict("Nothing was used this week", { code: "NOTHING_TO_REFUND" });
    }
    const period = await tx.usagePeriod.update({
      where: { id: periodId },
      data: { usedMicroUsd: { increment: applied } },
    });
    return tx.usageEntry.create({
      data: {
        userId,
        periodId,
        type: "ADJUSTMENT",
        amountMicroUsd: applied,
        usedAfterMicroUsd: period.usedMicroUsd,
        units: { reason, adminId, requestedMicroUsd: amountMicroUsd },
      },
    });
  });
}
