import "server-only";
import { prisma, type Db } from "@/server/db";
import { Prisma } from "@/server/generated/prisma/client";
import { RUNPOD_JOB_TYPES } from "@/server/modules/processing/dispatch";
import { PROCESSING_MACHINES, type ProcessingMachine } from "@/shared/constants/plans";

const DAY_MS = 24 * 60 * 60 * 1000;
const GB = 1_000_000_000;
const SEEN_LIMIT = 50_000;

export const R2_MICRO_USD_PER_GB_MONTH = 15_000;
export const DASHBOARD_RANGES = [30, 90] as const;
export type DashboardRange = (typeof DASHBOARD_RANGES)[number];

export function utcDay(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export function daysBefore(day: Date, days: number) {
  return new Date(day.getTime() - days * DAY_MS);
}

export function dayKey(day: Date) {
  return day.toISOString().slice(0, 10);
}

const seen = new Map<string, number>();

export async function markActive(userId: string, now = new Date()) {
  const day = utcDay(now);
  if (seen.get(userId) === day.getTime()) return;
  if (seen.size >= SEEN_LIMIT) seen.clear();
  try {
    await prisma.userActivityDay.createMany({ data: [{ userId, day }], skipDuplicates: true });
    seen.set(userId, day.getTime());
  } catch (err) {
    console.error("User activity not recorded:", err);
  }
}

export function forgetActivityCache() {
  seen.clear();
}

async function storageBytes() {
  const sum = await prisma.user.aggregate({ _sum: { storageUsedBytes: true } });
  return sum._sum.storageUsedBytes ?? 0n;
}

export async function recordDailyStats(now = new Date()) {
  const day = utcDay(now);
  const users = await prisma.user.count();
  const bytes = await storageBytes();
  await prisma.dailyStat.upsert({
    where: { day },
    create: { day, users, storageBytes: bytes },
    update: { users, storageBytes: bytes },
  });
  return { day: dayKey(day), users, storageBytes: bytes.toString() };
}

async function activeUsers(since: Date) {
  const [row] = await prisma.$queryRaw<{ count: number }[]>`
    SELECT count(DISTINCT "id")::int AS "count" FROM (
      SELECT "userId" AS "id" FROM "user_activity_day" WHERE "day" >= ${since}::date
      UNION SELECT "userId" FROM "session" WHERE "updatedAt" >= ${since}
      UNION SELECT "ownerId" FROM "project" WHERE "lastOpenedAt" >= ${since}
    ) AS "active"
  `;
  return row?.count ?? 0;
}

export type ProcessingDay = { day: string; cloudflareMicroUsd: number; runpodMicroUsd: number };

export const RUNPOD_TYPES: string[] = RUNPOD_JOB_TYPES;

export function machineCost(machine: ProcessingMachine, seconds: number) {
  return Math.round(Math.max(0, seconds) * PROCESSING_MACHINES[machine].microUsdPerSecond);
}

type ProcessingRow = { day: Date; runpod: boolean; seconds: number };

function processingRows(db: Db, where: Prisma.Sql, now: Date) {
  return db.$queryRaw<ProcessingRow[]>`
    SELECT "day", "runpod", sum("seconds")::float8 AS "seconds" FROM (
      SELECT date_trunc('day', "startedAt")::date AS "day",
             "type"::text = ANY(${RUNPOD_TYPES}) AS "runpod",
             EXTRACT(EPOCH FROM max(COALESCE("finishedAt", ${now})) - "startedAt") AS "seconds"
      FROM "processing_job"
      WHERE ${where}
      GROUP BY "assetId", "startedAt", 2
    ) AS "runs"
    GROUP BY "day", "runpod"
  `;
}

function costByDay(rows: ProcessingRow[]) {
  const byDay = new Map<string, ProcessingDay>();
  for (const row of rows) {
    const day = dayKey(row.day);
    const entry = byDay.get(day) ?? { day, cloudflareMicroUsd: 0, runpodMicroUsd: 0 };
    if (row.runpod) entry.runpodMicroUsd += machineCost("RUNPOD_CPU5C_8", row.seconds);
    else entry.cloudflareMicroUsd += machineCost("CLOUDFLARE_STANDARD_2", row.seconds);
    byDay.set(day, entry);
  }
  return byDay;
}

export async function processingByDay(since: Date, now: Date): Promise<ProcessingDay[]> {
  const byDay = costByDay(await processingRows(prisma, Prisma.sql`"startedAt" >= ${since}`, now));
  const deleted = await prisma.deletedProcessingCost.findMany({ where: { day: { gte: since } } });
  for (const row of deleted) {
    const day = dayKey(row.day);
    const entry = byDay.get(day) ?? { day, cloudflareMicroUsd: 0, runpodMicroUsd: 0 };
    entry.cloudflareMicroUsd += Number(row.cloudflareMicroUsd);
    entry.runpodMicroUsd += Number(row.runpodMicroUsd);
    byDay.set(day, entry);
  }
  return [...byDay.values()];
}

export async function keepProcessingCost(db: Db, userId: string, now = new Date()) {
  const where = Prisma.sql`"userId" = ${userId} AND "startedAt" IS NOT NULL`;
  const days = [...costByDay(await processingRows(db, where, now)).values()];
  for (const { day, cloudflareMicroUsd, runpodMicroUsd } of days) {
    const cloudflare = BigInt(cloudflareMicroUsd);
    const runpod = BigInt(runpodMicroUsd);
    await db.deletedProcessingCost.upsert({
      where: { day: new Date(`${day}T00:00:00Z`) },
      create: {
        day: new Date(`${day}T00:00:00Z`),
        cloudflareMicroUsd: cloudflare,
        runpodMicroUsd: runpod,
      },
      update: {
        cloudflareMicroUsd: { increment: cloudflare },
        runpodMicroUsd: { increment: runpod },
      },
    });
  }
  return days.reduce((sum, day) => sum + day.cloudflareMicroUsd + day.runpodMicroUsd, 0);
}

async function countByDay(sql: Promise<{ day: Date; count: number }[]>) {
  return new Map((await sql).map((row) => [dayKey(row.day), row.count]));
}

export type DashboardDay = {
  day: string;
  signups: number;
  active: number | null;
  users: number | null;
  storageBytes: string | null;
  cloudflareMicroUsd: number;
  runpodMicroUsd: number;
};

export type Dashboard = {
  users: {
    total: number;
    admins: number;
    newToday: number;
    new7: number;
    new30: number;
    active7: number;
    active30: number;
  };
  storage: { bytes: string; r2MicroUsdPerMonth: number };
  processing: { todayMicroUsd: number; last30MicroUsd: number };
  range: DashboardRange;
  days: DashboardDay[];
};

export async function getDashboard(
  range: DashboardRange = 30,
  now = new Date(),
): Promise<Dashboard> {
  const today = utcDay(now);
  const from = daysBefore(today, range - 1);
  const costFrom = daysBefore(today, Math.max(range, 30) - 1);

  const total = await prisma.user.count();
  const admins = await prisma.user.count({ where: { role: "ADMIN" } });
  const newToday = await prisma.user.count({ where: { createdAt: { gte: today } } });
  const new7 = await prisma.user.count({ where: { createdAt: { gte: daysBefore(today, 6) } } });
  const new30 = await prisma.user.count({ where: { createdAt: { gte: daysBefore(today, 29) } } });
  const active7 = await activeUsers(daysBefore(today, 6));
  const active30 = await activeUsers(daysBefore(today, 29));
  const bytes = await storageBytes();

  const signups = await countByDay(prisma.$queryRaw`
    SELECT date_trunc('day', "createdAt")::date AS "day", count(*)::int AS "count"
    FROM "user" WHERE "createdAt" >= ${from} GROUP BY 1
  `);
  const active = await countByDay(prisma.$queryRaw`
    SELECT "day", count(*)::int AS "count"
    FROM "user_activity_day" WHERE "day" >= ${from}::date GROUP BY 1
  `);
  const snapshots = new Map(
    (await prisma.dailyStat.findMany({ where: { day: { gte: from } } })).map((stat) => [
      dayKey(stat.day),
      stat,
    ]),
  );
  const processing = new Map((await processingByDay(costFrom, now)).map((day) => [day.day, day]));
  const firstActive = await prisma.userActivityDay.findFirst({
    orderBy: { day: "asc" },
    select: { day: true },
  });

  const days: DashboardDay[] = [];
  for (let offset = range - 1; offset >= 0; offset--) {
    const day = daysBefore(today, offset);
    const key = dayKey(day);
    const snapshot = snapshots.get(key);
    const cost = processing.get(key);
    days.push({
      day: key,
      signups: signups.get(key) ?? 0,
      active: firstActive && day >= firstActive.day ? (active.get(key) ?? 0) : null,
      users: snapshot?.users ?? null,
      storageBytes: snapshot ? snapshot.storageBytes.toString() : null,
      cloudflareMicroUsd: cost?.cloudflareMicroUsd ?? 0,
      runpodMicroUsd: cost?.runpodMicroUsd ?? 0,
    });
  }

  const spent = (day: ProcessingDay | undefined) =>
    (day?.cloudflareMicroUsd ?? 0) + (day?.runpodMicroUsd ?? 0);
  let last30MicroUsd = 0;
  for (let offset = 0; offset < 30; offset++) {
    last30MicroUsd += spent(processing.get(dayKey(daysBefore(today, offset))));
  }

  return {
    users: { total, admins, newToday, new7, new30, active7, active30 },
    storage: {
      bytes: bytes.toString(),
      r2MicroUsdPerMonth: Math.round((Number(bytes) / GB) * R2_MICRO_USD_PER_GB_MONTH),
    },
    processing: { todayMicroUsd: spent(processing.get(dayKey(today))), last30MicroUsd },
    range,
    days,
  };
}
