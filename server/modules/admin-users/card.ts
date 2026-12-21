import "server-only";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import type { Prisma } from "@/server/generated/prisma/client";
import { billingAvailable } from "@/server/modules/billing/account";
import { USAGE_RESET } from "@/server/modules/billing/catalog";
import { currentCard, listBillingPayments } from "@/server/modules/billing/manage";
import { PLAN_CHANGE } from "@/server/modules/billing/sync";
import { otherClaims } from "@/server/modules/billing/trial-claims";
import { grantStateOf } from "@/server/modules/grants";
import { filesDeletionOf } from "@/server/modules/retention/rules";
import { userProcessingCost } from "@/server/modules/stats/processing";
import { findUserRow } from ".";

const DAY_MS = 24 * 60 * 60 * 1000;
export const CARD_WEEKS = 8;
export const CARD_ENTRIES = 30;
export const CARD_RESETS = 20;
export const CARD_GRANTS = 10;
export const CARD_STORAGE_DELETIONS = 10;
export const CARD_PROJECTS = 100;
export const CARD_JOBS = 50;
export const FAILED_JOBS_DAYS = 30;
export const PROCESSING_COST_DAYS = 30;

const OPEN_JOB_STATUSES = ["QUEUED", "RUNNING", "DEFERRED"] as const;

type CardOptions = { now?: Date; billingEnabled?: boolean };

function unitText(units: Prisma.JsonValue | null, key: string) {
  if (!units || typeof units !== "object" || Array.isArray(units)) return null;
  const value = units[key];
  return typeof value === "string" ? value : null;
}

function unitFlag(units: Prisma.JsonValue | null, key: string) {
  return Boolean(
    units && typeof units === "object" && !Array.isArray(units) && units[key] === true,
  );
}

function shareOf(amount: bigint, budget: bigint) {
  return budget > 0n ? Number(amount) / Number(budget) : null;
}

async function linkedAccounts(userId: string) {
  const claim = await prisma.trialClaim.findUnique({ where: { userId } });
  if (!claim) return { claim: null, linked: [] };
  const matches: Prisma.TrialClaimWhereInput[] = [];
  if (claim.cardFingerprint) matches.push({ cardFingerprint: claim.cardFingerprint });
  if (claim.whopMemberId) matches.push({ whopMemberId: claim.whopMemberId });
  const others = matches.length
    ? await prisma.trialClaim.findMany({
        where: { AND: [otherClaims(userId), { OR: matches }] },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          userId: true,
          cardFingerprint: true,
          whopMemberId: true,
          deniedAt: true,
          createdAt: true,
          user: { select: { email: true } },
        },
      })
    : [];
  return {
    claim: { createdAt: claim.createdAt, deniedAt: claim.deniedAt },
    linked: others.map((other) => ({
      id: other.id,
      userId: other.userId,
      email: other.user?.email ?? null,
      sameCard: Boolean(claim.cardFingerprint && other.cardFingerprint === claim.cardFingerprint),
      sameWhopMember: Boolean(claim.whopMemberId && other.whopMemberId === claim.whopMemberId),
      trialAt: other.createdAt,
      deniedAt: other.deniedAt,
    })),
  };
}

async function usage(userId: string, now: Date) {
  const [periods, entries, resets] = await Promise.all([
    prisma.usagePeriod.findMany({
      where: { userId, startsAt: { lte: now } },
      orderBy: { startsAt: "desc" },
      take: CARD_WEEKS,
    }),
    prisma.usageEntry.findMany({
      where: { userId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: CARD_ENTRIES,
      include: { period: { select: { budgetMicroUsd: true } } },
    }),
    prisma.usageReset.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: CARD_RESETS,
    }),
  ]);
  const names = await jobAssetNames(
    entries.filter((entry) => entry.jobId && !unitText(entry.units, "assetName")),
  );
  const weeks = periods.map((period) => ({
    id: period.id,
    startsAt: period.startsAt,
    endsAt: period.endsAt,
    current: period.endsAt > now,
    planId: period.planId,
    budgetMicroUsd: period.budgetMicroUsd,
    usedMicroUsd: period.usedMicroUsd,
    heldMicroUsd: period.heldMicroUsd,
    usedShare: shareOf(period.usedMicroUsd + period.heldMicroUsd, period.budgetMicroUsd),
    lastResetAt: period.lastResetAt,
  }));
  return {
    week: weeks.find((week) => week.current) ?? null,
    weeks,
    entries: entries.map((entry) => ({
      id: entry.id,
      at: entry.createdAt,
      type: entry.type,
      kind: entry.kind,
      amountMicroUsd: entry.amountMicroUsd,
      costMicroUsd: entry.costMicroUsd,
      share: shareOf(entry.amountMicroUsd, entry.period.budgetMicroUsd),
      jobType: unitText(entry.units, "jobType"),
      reason: unitText(entry.units, "reason"),
      free: unitFlag(entry.units, "free"),
      assetName:
        unitText(entry.units, "assetName") ??
        (entry.jobId ? (names.get(entry.jobId) ?? null) : null),
    })),
    resets: resets.map((reset) => ({
      id: reset.id,
      planId: reset.planId,
      priceMicroUsd: reset.priceMicroUsd,
      status: reset.status,
      createdAt: reset.createdAt,
      paidAt: reset.paidAt,
      expiresAt: reset.expiresAt,
      appliedAt: reset.appliedAt,
    })),
    resetsInStock: resets.filter(
      (reset) => reset.status === "PAID" && (!reset.expiresAt || reset.expiresAt > now),
    ).length,
  };
}

async function jobAssetNames(entries: { jobId: string | null }[]) {
  const ids = entries.map((entry) => entry.jobId!);
  if (!ids.length) return new Map<string, string>();
  const jobs = await prisma.processingJob.findMany({
    where: { id: { in: ids } },
    select: { id: true, asset: { select: { originalName: true } } },
  });
  return new Map(jobs.map((job) => [job.id, job.asset.originalName]));
}

async function projects(userId: string) {
  const [rows, total] = await Promise.all([
    prisma.project.findMany({
      where: { ownerId: userId, deletedAt: null },
      orderBy: { updatedAt: "desc" },
      take: CARD_PROJECTS,
      select: {
        id: true,
        name: true,
        sizeBytes: true,
        createdAt: true,
        updatedAt: true,
        lastOpenedAt: true,
        _count: { select: { assets: { where: { deletedAt: null } } } },
      },
    }),
    prisma.project.count({ where: { ownerId: userId, deletedAt: null } }),
  ]);
  return {
    total,
    items: rows.map(({ _count, ...project }) => ({ ...project, files: _count.assets })),
  };
}

async function processing(userId: string, now: Date) {
  const failedSince = new Date(now.getTime() - FAILED_JOBS_DAYS * DAY_MS);
  const jobs = await prisma.processingJob.findMany({
    where: {
      userId,
      OR: [
        { status: { in: [...OPEN_JOB_STATUSES] } },
        { status: "FAILED", updatedAt: { gte: failedSince } },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: CARD_JOBS,
    select: {
      id: true,
      type: true,
      status: true,
      attempts: true,
      error: true,
      createdAt: true,
      startedAt: true,
      finishedAt: true,
      updatedAt: true,
      asset: { select: { originalName: true } },
      project: { select: { name: true } },
    },
  });
  const item = (job: (typeof jobs)[number]) => ({
    id: job.id,
    type: job.type,
    status: job.status,
    attempts: job.attempts,
    error: job.error,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt ?? job.updatedAt,
    assetName: job.asset.originalName,
    projectName: job.project.name,
  });
  const cost = await userProcessingCost(
    userId,
    new Date(now.getTime() - PROCESSING_COST_DAYS * DAY_MS),
    now,
  );
  return {
    open: jobs.filter((job) => job.status !== "FAILED").map(item),
    failed: jobs.filter((job) => job.status === "FAILED").map(item),
    cost,
  };
}

export async function getUserCard(id: string, options: CardOptions = {}) {
  const now = options.now ?? new Date();
  const billingEnabled = options.billingEnabled ?? env.BILLING_ENABLED;
  const row = await findUserRow(id, { now, billingEnabled });
  if (!row) return null;

  const [user, sessions, grants, grantEnds, storageDeletions, trial, usageData, projectData, jobs] =
    await Promise.all([
      prisma.user.findUniqueOrThrow({
        where: { id },
        select: {
          lastSignInAt: true,
          twoFactorEnabled: true,
          blockedAt: true,
          blockedUntil: true,
          blockReason: true,
          blockedById: true,
          adminRole: { select: { name: true } },
          accounts: { select: { providerId: true }, orderBy: { createdAt: "asc" } },
          subscription: true,
        },
      }),
      prisma.session.findMany({
        where: { userId: id, expiresAt: { gt: now } },
        orderBy: { updatedAt: "desc" },
        select: {
          id: true,
          createdAt: true,
          updatedAt: true,
          expiresAt: true,
          ipAddress: true,
          userAgent: true,
          city: true,
          country: true,
        },
      }),
      prisma.accessGrant.findMany({
        where: { email: row.email.toLowerCase() },
        orderBy: { startsAt: "desc" },
        take: CARD_GRANTS,
        include: {
          createdBy: { select: { email: true } },
          revokedBy: { select: { email: true } },
        },
      }),
      prisma.accessGrant.findMany({
        where: { email: row.email.toLowerCase() },
        select: { revokedAt: true, endsAt: true },
      }),
      prisma.storageDeletion.findMany({
        where: { userId: id },
        orderBy: { createdAt: "desc" },
        take: CARD_STORAGE_DELETIONS,
        select: {
          id: true,
          reason: true,
          projects: true,
          bytes: true,
          projectNames: true,
          createdAt: true,
        },
      }),
      linkedAccounts(id),
      usage(id, now),
      projects(id),
      processing(id, now),
    ]);

  const blockedBy =
    row.blocked && user.blockedById
      ? await prisma.user.findUnique({
          where: { id: user.blockedById },
          select: { email: true },
        })
      : null;

  const lastSessionAt = sessions.reduce<Date | null>(
    (latest, session) => (!latest || session.createdAt > latest ? session.createdAt : latest),
    null,
  );

  return {
    ...row,
    signInMethods: [...new Set(user.accounts.map((account) => account.providerId))],
    lastSignInAt: user.lastSignInAt ?? lastSessionAt,
    twoFactorEnabled: user.twoFactorEnabled,
    adminRoleName: user.adminRole?.name ?? null,
    block: row.blocked
      ? {
          at: user.blockedAt,
          until: user.blockedUntil,
          reason: user.blockReason,
          by: blockedBy?.email ?? null,
        }
      : null,
    sessions,
    subscription: user.subscription,
    filesDeletion: billingEnabled
      ? filesDeletionOf(
          {
            subscription: user.subscription,
            grants: row.emailVerified ? grantEnds : [],
          },
          now,
        )
      : null,
    storageDeletions,
    grants: grants.map((grant) => ({
      id: grant.id,
      planId: grant.planId,
      unlimited: grant.unlimited,
      note: grant.note,
      startsAt: grant.startsAt,
      endsAt: grant.endsAt,
      revokedAt: grant.revokedAt,
      createdBy: grant.createdBy?.email ?? null,
      revokedBy: grant.revokedBy?.email ?? null,
      state: grantStateOf(grant, now),
      applies: row.emailVerified && grantStateOf(grant, now) === "ACTIVE" && grant.startsAt <= now,
    })),
    trial,
    usage: usageData,
    projects: projectData,
    processing: jobs,
  };
}

export type UserCard = NonNullable<Awaited<ReturnType<typeof getUserCard>>>;

export type PaymentPurpose = "SUBSCRIPTION" | "USAGE_RESET" | "PLAN_CHANGE" | "TRIAL_START";

type BillingSource = {
  card: typeof currentCard;
  payments: typeof listBillingPayments;
};

export async function getUserBilling(
  user: Pick<UserCard, "id" | "whopMemberId">,
  {
    billingEnabled = env.BILLING_ENABLED,
    source = { card: currentCard, payments: listBillingPayments } as BillingSource,
  } = {},
) {
  if (!billingEnabled || !billingAvailable() || !user.whopMemberId) {
    return { connected: false as const };
  }
  const [card, payments, resets] = await Promise.all([
    source.card(user.id).catch(() => undefined),
    source.payments(user.id).catch(() => undefined),
    prisma.usageReset.findMany({
      where: { userId: user.id },
      select: { providerPaymentId: true },
    }),
  ]);
  const resetPayments = new Set(resets.map((reset) => reset.providerPaymentId));
  return {
    connected: true as const,
    card,
    payments: payments?.map((payment) => {
      const purpose: PaymentPurpose =
        payment.purpose === USAGE_RESET || resetPayments.has(payment.id)
          ? "USAGE_RESET"
          : payment.purpose === PLAN_CHANGE
            ? "PLAN_CHANGE"
            : payment.trialStart
              ? "TRIAL_START"
              : "SUBSCRIPTION";
      return { ...payment, purpose };
    }),
  };
}

export type UserBilling = Awaited<ReturnType<typeof getUserBilling>>;
