import "server-only";
import { prisma } from "@/server/db";
import { Prisma, type ProcessingJobType } from "@/server/generated/prisma/client";
import {
  RUNPOD_TYPES,
  dayKey,
  daysBefore,
  machineCost,
  processingByDay,
  utcDay,
  type ProcessingDay,
} from ".";

export const PROCESSING_RANGES = [7, 30, 90] as const;
export type ProcessingRange = (typeof PROCESSING_RANGES)[number];

export const PROCESSING_FAILED_LIMIT = 20;
export const PROCESSING_USERS_LIMIT = 50;

export const ERROR_REASONS = [
  "LIMIT",
  "NOT_PICKED_UP",
  "STOPPED_RESPONDING",
  "CRASHED",
  "FILE",
  "FFMPEG",
  "TRANSFER",
  "OTHER",
] as const;
export type ErrorReason = (typeof ERROR_REASONS)[number];

const REASON_PATTERNS: [ErrorReason, RegExp][] = [
  [
    "LIMIT",
    /^(USAGE_LIMIT_REACHED|PAYMENT_OVERDUE|SUBSCRIPTION_REQUIRED|SUBSCRIPTION_ENDED|STORAGE_QUOTA_EXCEEDED)$/,
  ],
  ["NOT_PICKED_UP", /^Media worker did not pick up the job/],
  ["STOPPED_RESPONDING", /^Media worker stopped responding/],
  ["CRASHED", /^Media worker (exited with code|timed out after|failed$)/],
  [
    "FILE",
    /^(File has no (video|audio) track|File duration is unknown|Range is outside the file|Original could not be probed)/,
  ],
  ["FFMPEG", /^ff(mpeg|probe) exited/],
  ["TRANSFER", /download|upload|fetch failed|ECONN|ETIMEDOUT|socket|HTTP \d{3}|status \d{3}/i],
];

export function errorReason(error: string | null): ErrorReason {
  const text = error?.trim() ?? "";
  return REASON_PATTERNS.find(([, pattern]) => pattern.test(text))?.[0] ?? "OTHER";
}

type CostRow = { userId: string; runpod: boolean; seconds: number };

function costRows(since: Date, now: Date, userId?: string) {
  return prisma.$queryRaw<CostRow[]>`
    SELECT "userId", "runpod", sum("seconds")::float8 AS "seconds" FROM (
      SELECT "userId",
             "type"::text = ANY(${RUNPOD_TYPES}) AS "runpod",
             EXTRACT(EPOCH FROM max(COALESCE("finishedAt", ${now})) - "startedAt") AS "seconds"
      FROM "processing_job"
      WHERE "startedAt" >= ${since} ${userId ? Prisma.sql`AND "userId" = ${userId}` : Prisma.empty}
      GROUP BY "userId", "assetId", "startedAt", 2
    ) AS "runs"
    GROUP BY "userId", "runpod"
  `;
}

type Cost = { cloudflareMicroUsd: number; runpodMicroUsd: number };

function addCost(cost: Cost, row: CostRow) {
  if (row.runpod) cost.runpodMicroUsd += machineCost("RUNPOD_CPU5C_8", row.seconds);
  else cost.cloudflareMicroUsd += machineCost("CLOUDFLARE_STANDARD_2", row.seconds);
}

export async function userProcessingCost(userId: string, since: Date, now = new Date()) {
  const cost: Cost = { cloudflareMicroUsd: 0, runpodMicroUsd: 0 };
  for (const row of await costRows(since, now, userId)) addCost(cost, row);
  return cost;
}

type TimeRow = {
  type: ProcessingJobType;
  jobs: number;
  waitSeconds: number | null;
  runSeconds: number | null;
  runP95Seconds: number | null;
  mediaRunSeconds: number | null;
  mediaMs: number | null;
};

function timeRows(since: Date) {
  return prisma.$queryRaw<TimeRow[]>`
    SELECT "type", count(*)::int AS "jobs",
           avg("wait") FILTER (WHERE "attempts" = 1 AND NOT "full")::float8 AS "waitSeconds",
           avg("run")::float8 AS "runSeconds",
           percentile_cont(0.95) WITHIN GROUP (ORDER BY "run")::float8 AS "runP95Seconds",
           sum("run") FILTER (WHERE "mediaMs" > 0)::float8 AS "mediaRunSeconds",
           sum("mediaMs") FILTER (WHERE "mediaMs" > 0)::float8 AS "mediaMs"
    FROM (
      SELECT j."type", j."attempts", j."full",
             EXTRACT(EPOCH FROM j."startedAt" - j."createdAt") AS "wait",
             EXTRACT(EPOCH FROM j."finishedAt" - j."startedAt") AS "run",
             CASE WHEN r."id" IS NOT NULL THEN r."endMs" - r."startMs" ELSE a."durationMs" END AS "mediaMs"
      FROM "processing_job" j
      JOIN "asset" a ON a."id" = j."assetId"
      LEFT JOIN "asset_proxy_range" r ON r."id" = j."proxyRangeId"
      WHERE j."status" = 'SUCCEEDED' AND j."finishedAt" >= ${since} AND j."startedAt" IS NOT NULL
    ) AS "done"
    GROUP BY "type"
  `;
}

type ErrorRow = { type: ProcessingJobType; error: string | null; jobs: number; lastAt: Date };

function errorRows(since: Date) {
  return prisma.$queryRaw<ErrorRow[]>`
    SELECT "type", "error", count(*)::int AS "jobs", max("finishedAt") AS "lastAt"
    FROM "processing_job"
    WHERE "status" = 'FAILED' AND "finishedAt" >= ${since}
    GROUP BY "type", "error"
  `;
}

export type ProcessingTime = {
  type: ProcessingJobType;
  jobs: number;
  waitSeconds: number | null;
  runSeconds: number | null;
  runP95Seconds: number | null;
  secondsPerMediaMinute: number | null;
};

export type ProcessingErrorGroup = {
  type: ProcessingJobType;
  reason: ErrorReason;
  jobs: number;
  lastAt: Date;
  example: string | null;
};

export type ProcessingUserCost = Cost & {
  userId: string;
  email: string;
  jobs: number;
};

export type ProcessingReport = {
  range: ProcessingRange;
  jobs: { succeeded: number; failed: number; cancelled: number; open: number };
  cost: Cost;
  times: ProcessingTime[];
  errors: ProcessingErrorGroup[];
  failed: {
    id: string;
    type: ProcessingJobType;
    error: string | null;
    reason: ErrorReason;
    attempts: number;
    finishedAt: Date | null;
    userId: string;
    email: string;
    assetName: string;
    projectName: string;
  }[];
  days: ProcessingDay[];
  users: ProcessingUserCost[];
  usersWithCost: number;
  deletedUsers: Cost;
};

function times(rows: TimeRow[]): ProcessingTime[] {
  return rows.map((row) => ({
    type: row.type,
    jobs: row.jobs,
    waitSeconds: row.waitSeconds,
    runSeconds: row.runSeconds,
    runP95Seconds: row.runP95Seconds,
    secondsPerMediaMinute:
      RUNPOD_TYPES.includes(row.type) && row.mediaMs && row.mediaRunSeconds !== null
        ? row.mediaRunSeconds / (row.mediaMs / 60_000)
        : null,
  }));
}

function errorGroups(rows: ErrorRow[]): ProcessingErrorGroup[] {
  const groups = new Map<string, ProcessingErrorGroup>();
  for (const row of rows) {
    const reason = errorReason(row.error);
    const key = `${row.type}:${reason}`;
    const group = groups.get(key);
    if (!group) {
      groups.set(key, {
        type: row.type,
        reason,
        jobs: row.jobs,
        lastAt: row.lastAt,
        example: row.error,
      });
      continue;
    }
    group.jobs += row.jobs;
    if (row.lastAt > group.lastAt) {
      group.lastAt = row.lastAt;
      group.example = row.error;
    }
  }
  return [...groups.values()].sort((a, b) => b.jobs - a.jobs || +b.lastAt - +a.lastAt);
}

async function userCosts(since: Date, now: Date) {
  const byUser = new Map<string, Cost>();
  for (const row of await costRows(since, now)) {
    const cost = byUser.get(row.userId) ?? { cloudflareMicroUsd: 0, runpodMicroUsd: 0 };
    addCost(cost, row);
    byUser.set(row.userId, cost);
  }
  const top = [...byUser.entries()]
    .map(([userId, cost]) => ({ userId, ...cost }))
    .sort(
      (a, b) => b.cloudflareMicroUsd + b.runpodMicroUsd - (a.cloudflareMicroUsd + a.runpodMicroUsd),
    )
    .slice(0, PROCESSING_USERS_LIMIT);
  const ids = top.map((row) => row.userId);
  const people = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, email: true },
  });
  const jobs = await prisma.processingJob.groupBy({
    by: ["userId"],
    where: { userId: { in: ids }, startedAt: { gte: since } },
    _count: { _all: true },
  });
  const emails = new Map(people.map((person) => [person.id, person.email]));
  const counts = new Map(jobs.map((row) => [row.userId, row._count._all]));
  return {
    users: top.map((row) => ({
      ...row,
      email: emails.get(row.userId) ?? row.userId,
      jobs: counts.get(row.userId) ?? 0,
    })),
    usersWithCost: byUser.size,
  };
}

export async function getProcessingReport(
  range: ProcessingRange = 30,
  now = new Date(),
): Promise<ProcessingReport> {
  const today = utcDay(now);
  const since = daysBefore(today, range - 1);

  const finished = await prisma.processingJob.groupBy({
    by: ["status"],
    where: { status: { in: ["SUCCEEDED", "FAILED", "CANCELLED"] }, finishedAt: { gte: since } },
    _count: { _all: true },
  });
  const open = await prisma.processingJob.count({
    where: { status: { in: ["QUEUED", "RUNNING", "DEFERRED"] } },
  });
  const finishedCount = (status: string) =>
    finished.find((row) => row.status === status)?._count._all ?? 0;

  const failedJobs = await prisma.processingJob.findMany({
    where: { status: "FAILED", finishedAt: { gte: since } },
    orderBy: { finishedAt: "desc" },
    take: PROCESSING_FAILED_LIMIT,
    select: {
      id: true,
      type: true,
      error: true,
      attempts: true,
      finishedAt: true,
      userId: true,
      user: { select: { email: true } },
      asset: { select: { originalName: true } },
      project: { select: { name: true } },
    },
  });

  const byDay = new Map((await processingByDay(since, now)).map((day) => [day.day, day]));
  const days: ProcessingDay[] = [];
  for (let offset = range - 1; offset >= 0; offset--) {
    const day = dayKey(daysBefore(today, offset));
    days.push(byDay.get(day) ?? { day, cloudflareMicroUsd: 0, runpodMicroUsd: 0 });
  }
  const cost = days.reduce(
    (sum, day) => ({
      cloudflareMicroUsd: sum.cloudflareMicroUsd + day.cloudflareMicroUsd,
      runpodMicroUsd: sum.runpodMicroUsd + day.runpodMicroUsd,
    }),
    { cloudflareMicroUsd: 0, runpodMicroUsd: 0 },
  );

  const deleted = await prisma.deletedProcessingCost.aggregate({
    where: { day: { gte: since } },
    _sum: { cloudflareMicroUsd: true, runpodMicroUsd: true },
  });
  const { users, usersWithCost } = await userCosts(since, now);

  return {
    range,
    jobs: {
      succeeded: finishedCount("SUCCEEDED"),
      failed: finishedCount("FAILED"),
      cancelled: finishedCount("CANCELLED"),
      open,
    },
    cost,
    times: times(await timeRows(since)),
    errors: errorGroups(await errorRows(since)),
    failed: failedJobs.map((job) => ({
      id: job.id,
      type: job.type,
      error: job.error,
      reason: errorReason(job.error),
      attempts: job.attempts,
      finishedAt: job.finishedAt,
      userId: job.userId,
      email: job.user.email,
      assetName: job.asset.originalName,
      projectName: job.project.name,
    })),
    days,
    users,
    usersWithCost,
    deletedUsers: {
      cloudflareMicroUsd: Number(deleted._sum.cloudflareMicroUsd ?? 0n),
      runpodMicroUsd: Number(deleted._sum.runpodMicroUsd ?? 0n),
    },
  };
}
