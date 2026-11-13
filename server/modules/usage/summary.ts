import "server-only";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import type { UsageEntryType, UsagePeriod } from "@/server/generated/prisma/client";
import { resolveAccess } from "@/server/modules/access/rules";
import { USAGE_KINDS, type UsageKind } from "@/shared/constants/plans";
import { usageLimitFor } from "./ledger";
import { currentUsagePeriod } from "./period";

export const RECENT_ENTRIES = 20;

export type UsageSummaryEntry = {
  id: string;
  at: Date;
  type: UsageEntryType;
  kind: UsageKind | null;
  share: number;
  jobType: string | null;
  assetName: string | null;
};

export type UsageSummary = {
  billingEnabled: boolean;
  status: ReturnType<typeof resolveAccess>["status"];
  week: { startsAt: Date; endsAt: Date; planId: string } | null;
  usedShare: number;
  heldShare: number;
  canUseAi: boolean;
  canProcess: boolean;
  canCreate: boolean;
  byKind: Record<UsageKind, number>;
  adjustedShare: number;
  recent: UsageSummaryEntry[];
};

type SummaryOptions = { recent?: boolean; now?: Date };

const emptyByKind = () =>
  Object.fromEntries(USAGE_KINDS.map((kind) => [kind, 0])) as Record<UsageKind, number>;

function shareOf(amount: bigint, period: Pick<UsagePeriod, "budgetMicroUsd">) {
  if (period.budgetMicroUsd <= 0n) return 0;
  return Number(amount) / Number(period.budgetMicroUsd);
}

async function ownerOf(userId: string) {
  const [user, subscription] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { createdAt: true, storageUsedBytes: true },
    }),
    prisma.subscription.findUnique({
      where: { userId },
      select: { status: true, planId: true, weekAnchorAt: true },
    }),
  ]);
  return { user, subscription };
}

export async function getUsageSummary(
  userId: string,
  { recent = false, now = new Date() }: SummaryOptions = {},
): Promise<UsageSummary> {
  const { user, subscription } = await ownerOf(userId);
  const period = await currentUsagePeriod(
    { userId, userCreatedAt: user.createdAt, subscription },
    now,
  );
  const access = resolveAccess({
    billingEnabled: env.BILLING_ENABLED,
    subscription,
    usage: period,
    storageUsedBytes: user.storageUsedBytes,
  });

  if (!period) {
    return {
      billingEnabled: env.BILLING_ENABLED,
      status: access.status,
      week: null,
      usedShare: 0,
      heldShare: 0,
      canUseAi: false,
      canProcess: false,
      canCreate: false,
      byKind: emptyByKind(),
      adjustedShare: 0,
      recent: [],
    };
  }

  const totals = await prisma.usageEntry.groupBy({
    by: ["type", "kind"],
    where: { periodId: period.id },
    _sum: { amountMicroUsd: true },
  });
  const byKind = emptyByKind();
  let adjusted = 0n;
  for (const { type, kind, _sum } of totals) {
    const amount = _sum.amountMicroUsd ?? 0n;
    if (type === "DEBIT" && kind) byKind[kind] += shareOf(amount, period);
    if (type === "ADJUSTMENT") adjusted += amount;
  }

  const spent = period.usedMicroUsd + period.heldMicroUsd;
  const fits = (kind: UsageKind) => !env.BILLING_ENABLED || spent < usageLimitFor(period, kind);

  return {
    billingEnabled: env.BILLING_ENABLED,
    status: access.status,
    week: { startsAt: period.startsAt, endsAt: period.endsAt, planId: period.planId },
    usedShare: shareOf(period.usedMicroUsd, period),
    heldShare: shareOf(period.heldMicroUsd, period),
    canUseAi: fits("CHAT"),
    canProcess: fits("PREVIEW"),
    canCreate: access.canCreate,
    byKind,
    adjustedShare: shareOf(adjusted, period),
    recent: recent ? await recentEntries(period) : [],
  };
}

async function recentEntries(period: UsagePeriod) {
  const entries = await prisma.usageEntry.findMany({
    where: { periodId: period.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: RECENT_ENTRIES,
    select: {
      id: true,
      createdAt: true,
      type: true,
      kind: true,
      amountMicroUsd: true,
      units: true,
      jobId: true,
    },
  });
  const unnamed = entries
    .filter((entry) => entry.jobId && !unitText(entry.units, "assetName"))
    .map((entry) => entry.jobId!);
  const jobs = unnamed.length
    ? await prisma.processingJob.findMany({
        where: { id: { in: unnamed } },
        select: { id: true, asset: { select: { originalName: true } } },
      })
    : [];
  const names = new Map(jobs.map((job) => [job.id, job.asset.originalName]));
  return entries.map((entry): UsageSummaryEntry => ({
    id: entry.id,
    at: entry.createdAt,
    type: entry.type,
    kind: entry.kind,
    share: shareOf(entry.amountMicroUsd, period),
    jobType: unitText(entry.units, "jobType"),
    assetName:
      unitText(entry.units, "assetName") ?? (entry.jobId ? names.get(entry.jobId) : null) ?? null,
  }));
}

function unitText(units: unknown, key: string) {
  if (!units || typeof units !== "object" || !(key in units)) return null;
  const value = (units as Record<string, unknown>)[key];
  return typeof value === "string" ? value : null;
}

export function toEditorUsageDTO(summary: UsageSummary) {
  return {
    billingEnabled: summary.billingEnabled,
    status: summary.status,
    usedShare: summary.usedShare,
    heldShare: summary.heldShare,
    canUseAi: summary.canUseAi,
    canProcess: summary.canProcess,
    canCreate: summary.canCreate,
    resetsAt: summary.week?.endsAt.toISOString() ?? null,
  };
}

export function serviceAccountUsageDTO(): ReturnType<typeof toEditorUsageDTO> {
  return {
    billingEnabled: env.BILLING_ENABLED,
    status: "ACTIVE",
    usedShare: 0,
    heldShare: 0,
    canUseAi: true,
    canProcess: true,
    canCreate: true,
    resetsAt: null,
  };
}
