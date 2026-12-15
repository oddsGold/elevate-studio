import "server-only";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import { Prisma } from "@/server/generated/prisma/client";
import { PLAN_IDS, PLANS, type PlanId } from "@/shared/constants/plans";

export const USER_STATUSES = [
  "TRIALING",
  "ACTIVE",
  "PAST_DUE",
  "CANCELED",
  "EXPIRED",
  "FREE_ACCESS",
  "NONE",
] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const USER_PLAN_FILTERS = [...PLAN_IDS, "NONE"] as const;
export type UserPlanFilter = (typeof USER_PLAN_FILTERS)[number];

export const USER_SORTS = ["created", "active", "storage", "usage"] as const;
export type UserSortKey = (typeof USER_SORTS)[number];

export const USER_PAGE_SIZES = [25, 50, 100] as const;
export const DEFAULT_USER_PAGE_SIZE = 50;
export const DEFAULT_USER_SORT = "-created";
export const NEAR_LIMIT_SHARE = 0.9;

export type UserFilters = {
  q?: string;
  plans?: UserPlanFilter[];
  statuses?: UserStatus[];
  from?: string;
  to?: string;
  nearLimit?: boolean;
  overStorage?: boolean;
  blocked?: boolean;
};

export type UserListQuery = UserFilters & {
  sort?: string;
  page?: number;
  pageSize?: number;
};

export type UserRow = {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  admin: boolean;
  blocked: boolean;
  createdAt: Date;
  lastActiveAt: Date | null;
  planId: PlanId | null;
  interval: "MONTH" | "YEAR" | null;
  status: UserStatus;
  unlimited: boolean;
  usageShare: number | null;
  storageUsedBytes: bigint;
  storageQuotaBytes: bigint | null;
  whopUserId: string | null;
  whopMemberId: string | null;
};

type RawRow = {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  role: string;
  blocked: boolean;
  createdAt: Date;
  lastActiveAt: Date | null;
  planId: string | null;
  interval: "MONTH" | "YEAR" | null;
  status: UserStatus;
  unlimited: boolean;
  usageShare: number | null;
  storageUsedBytes: bigint;
  storageQuotaBytes: bigint | null;
  whopUserId: string | null;
  whopMemberId: string | null;
};

function isOneOf<T extends string>(values: readonly T[], value: string): value is T {
  return (values as readonly string[]).includes(value);
}

function list(value: string | string[] | undefined) {
  const items = Array.isArray(value) ? value : value ? value.split(",") : [];
  return items.map((item) => item.trim()).filter(Boolean);
}

function single(value: string | string[] | undefined) {
  const text = Array.isArray(value) ? value[0] : value;
  return text?.trim() || undefined;
}

function day(value: string | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  return Number.isNaN(new Date(`${value}T00:00:00.000Z`).getTime()) ? undefined : value;
}

export function parseUserQuery(params: Record<string, string | string[] | undefined>) {
  const plans = [...new Set(list(params.plan))].filter((plan) => isOneOf(USER_PLAN_FILTERS, plan));
  const statuses = [...new Set(list(params.status))].filter((status) =>
    isOneOf(USER_STATUSES, status),
  );
  const sort = single(params.sort);
  const pageSize = Number(single(params.limit));
  const page = Math.floor(Number(single(params.page)));
  const query: UserListQuery = {
    q: single(params.q),
    plans: plans.length ? plans : undefined,
    statuses: statuses.length ? statuses : undefined,
    from: day(single(params.from)),
    to: day(single(params.to)),
    nearLimit: single(params.near) === "1" || undefined,
    overStorage: single(params.over) === "1" || undefined,
    blocked: single(params.blocked) === "1" || undefined,
    sort: sort && isOneOf(USER_SORTS, sort.replace(/^-/, "")) ? sort : DEFAULT_USER_SORT,
    pageSize: (USER_PAGE_SIZES as readonly number[]).includes(pageSize)
      ? pageSize
      : DEFAULT_USER_PAGE_SIZE,
    page: page > 0 ? page : 1,
  };
  return query;
}

export function userQueryParams(query: UserListQuery) {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.plans?.length) params.set("plan", query.plans.join(","));
  if (query.statuses?.length) params.set("status", query.statuses.join(","));
  if (query.from) params.set("from", query.from);
  if (query.to) params.set("to", query.to);
  if (query.nearLimit) params.set("near", "1");
  if (query.overStorage) params.set("over", "1");
  if (query.blocked) params.set("blocked", "1");
  if (query.sort && query.sort !== DEFAULT_USER_SORT) params.set("sort", query.sort);
  if (query.pageSize && query.pageSize !== DEFAULT_USER_PAGE_SIZE) {
    params.set("limit", String(query.pageSize));
  }
  if (query.page && query.page > 1) params.set("page", String(query.page));
  return params;
}

function quotaSql() {
  return Prisma.join(
    PLAN_IDS.map(
      (plan) => Prisma.sql`WHEN ${plan} THEN ${BigInt(PLANS[plan].storageBytes)}::bigint`,
    ),
    " ",
  );
}

function baseSql(now: Date, billingEnabled: boolean) {
  const planSql = billingEnabled
    ? Prisma.sql`COALESCE("g"."planId", "s"."planId")`
    : Prisma.sql`'MAX'`;
  return Prisma.sql`
    WITH "g" AS (
      SELECT DISTINCT ON ("email") "email", "planId", "unlimited"
      FROM "access_grant"
      WHERE "revokedAt" IS NULL AND "startsAt" <= ${now}
        AND ("endsAt" IS NULL OR "endsAt" > ${now})
      ORDER BY "email", "startsAt" DESC
    ),
    "w" AS (
      SELECT DISTINCT ON ("userId") "userId", "budgetMicroUsd", "usedMicroUsd", "heldMicroUsd"
      FROM "usage_period"
      WHERE "startsAt" <= ${now} AND "endsAt" > ${now}
      ORDER BY "userId", "startsAt" DESC
    ),
    "seen" AS (
      SELECT "userId", max("at") AS "at" FROM (
        SELECT "userId", "day"::timestamp AS "at" FROM "user_activity_day"
        UNION ALL SELECT "userId", "updatedAt" FROM "session"
        UNION ALL SELECT "ownerId", "lastOpenedAt" FROM "project" WHERE "lastOpenedAt" IS NOT NULL
      ) AS "events" GROUP BY "userId"
    ),
    "base" AS (
      SELECT
        "u"."id", "u"."email", "u"."name", "u"."emailVerified", "u"."role", "u"."createdAt",
        "u"."storageUsedBytes", "u"."whopUserId", "u"."whopMemberId",
        ("u"."blockedAt" IS NOT NULL
          AND ("u"."blockedUntil" IS NULL OR "u"."blockedUntil" > ${now})) AS "blocked",
        "seen"."at" AS "lastActiveAt",
        ${planSql} AS "planId",
        CASE WHEN ${billingEnabled} AND "g"."planId" IS NULL THEN "s"."interval" END AS "interval",
        CASE WHEN "g"."planId" IS NOT NULL THEN 'FREE_ACCESS'
             ELSE COALESCE("s"."status"::text, 'NONE') END AS "status",
        COALESCE("g"."unlimited", false) AS "unlimited",
        CASE WHEN COALESCE("g"."unlimited", false) OR "w"."budgetMicroUsd" IS NULL
               OR "w"."budgetMicroUsd" <= 0 THEN NULL
             ELSE ("w"."usedMicroUsd" + "w"."heldMicroUsd")::float8 / "w"."budgetMicroUsd"::float8
        END AS "usageShare"
      FROM "user" AS "u"
      LEFT JOIN "subscription" AS "s" ON "s"."userId" = "u"."id"
      LEFT JOIN "g" ON "u"."emailVerified" AND "g"."email" = lower("u"."email")
      LEFT JOIN "w" ON "w"."userId" = "u"."id"
      LEFT JOIN "seen" ON "seen"."userId" = "u"."id"
    ),
    "rows" AS (
      SELECT "base".*,
        CASE WHEN "unlimited" THEN NULL ELSE CASE "planId" ${quotaSql()} END END
          AS "storageQuotaBytes"
      FROM "base"
    )
  `;
}

function whereSql(filters: UserFilters) {
  const conditions: Prisma.Sql[] = [];
  const q = filters.q?.trim();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    conditions.push(Prisma.sql`(
      "email" ILIKE ${like} OR "name" ILIKE ${like}
      OR "id" = ${q} OR "whopUserId" = ${q} OR "whopMemberId" = ${q}
    )`);
  }
  if (filters.plans?.length) {
    const plans = filters.plans.filter((plan) => plan !== "NONE");
    const parts: Prisma.Sql[] = [];
    if (plans.length) parts.push(Prisma.sql`"planId" = ANY(${plans})`);
    if (filters.plans.includes("NONE")) parts.push(Prisma.sql`"planId" IS NULL`);
    conditions.push(Prisma.sql`(${Prisma.join(parts, " OR ")})`);
  }
  if (filters.statuses?.length) {
    conditions.push(Prisma.sql`"status" = ANY(${filters.statuses})`);
  }
  if (filters.from) {
    conditions.push(Prisma.sql`"createdAt" >= ${new Date(`${filters.from}T00:00:00.000Z`)}`);
  }
  if (filters.to) {
    const end = new Date(`${filters.to}T00:00:00.000Z`);
    end.setUTCDate(end.getUTCDate() + 1);
    conditions.push(Prisma.sql`"createdAt" < ${end}`);
  }
  if (filters.nearLimit) {
    conditions.push(Prisma.sql`"usageShare" >= ${NEAR_LIMIT_SHARE}`);
  }
  if (filters.overStorage) {
    conditions.push(Prisma.sql`"storageQuotaBytes" IS NOT NULL
      AND "storageUsedBytes" > "storageQuotaBytes"`);
  }
  if (filters.blocked) conditions.push(Prisma.sql`"blocked"`);
  return conditions.length ? Prisma.sql`WHERE ${Prisma.join(conditions, " AND ")}` : Prisma.empty;
}

const SORT_COLUMNS: Record<UserSortKey, Prisma.Sql> = {
  created: Prisma.sql`"createdAt"`,
  active: Prisma.sql`"lastActiveAt"`,
  storage: Prisma.sql`"storageUsedBytes"`,
  usage: Prisma.sql`"usageShare"`,
};

function orderSql(sort: string | undefined) {
  const value = sort ?? DEFAULT_USER_SORT;
  const key = value.replace(/^-/, "");
  const column = isOneOf(USER_SORTS, key) ? SORT_COLUMNS[key] : SORT_COLUMNS.created;
  const direction = value.startsWith("-")
    ? Prisma.sql`DESC NULLS LAST`
    : Prisma.sql`ASC NULLS LAST`;
  return Prisma.sql`ORDER BY ${column} ${direction}, "id" ASC`;
}

function toRow(row: RawRow): UserRow {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    emailVerified: row.emailVerified,
    admin: row.role === "ADMIN",
    blocked: row.blocked,
    createdAt: row.createdAt,
    lastActiveAt: row.lastActiveAt,
    planId: row.planId && isOneOf(PLAN_IDS, row.planId) ? row.planId : null,
    interval: row.interval,
    status: row.status,
    unlimited: row.unlimited,
    usageShare: row.usageShare,
    storageUsedBytes: row.storageUsedBytes,
    storageQuotaBytes: row.storageQuotaBytes,
    whopUserId: row.whopUserId,
    whopMemberId: row.whopMemberId,
  };
}

export async function listUsers(
  query: UserListQuery,
  { now = new Date(), billingEnabled = env.BILLING_ENABLED } = {},
) {
  const pageSize = query.pageSize ?? DEFAULT_USER_PAGE_SIZE;
  const base = baseSql(now, billingEnabled);
  const where = whereSql(query);
  const [{ total }] = await prisma.$queryRaw<{ total: number }[]>`
    ${base} SELECT count(*)::int AS "total" FROM "rows" ${where}
  `;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, query.page ?? 1), pages);
  const rows = await prisma.$queryRaw<RawRow[]>`
    ${base} SELECT * FROM "rows" ${where} ${orderSql(query.sort)}
    LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
  `;
  return { users: rows.map(toRow), total, page, pages, pageSize };
}

export async function exportUsers(
  query: UserListQuery,
  { now = new Date(), billingEnabled = env.BILLING_ENABLED } = {},
) {
  const rows = await prisma.$queryRaw<RawRow[]>`
    ${baseSql(now, billingEnabled)} SELECT * FROM "rows" ${whereSql(query)} ${orderSql(query.sort)}
  `;
  return rows.map(toRow);
}

export async function findUserRow(
  id: string,
  { now = new Date(), billingEnabled = env.BILLING_ENABLED } = {},
) {
  const [row] = await prisma.$queryRaw<RawRow[]>`
    ${baseSql(now, billingEnabled)} SELECT * FROM "rows" WHERE "id" = ${id}
  `;
  return row ? toRow(row) : null;
}

export const USER_STATUS_LABELS: Record<UserStatus, string> = {
  TRIALING: "Trial",
  ACTIVE: "Active",
  PAST_DUE: "Past due",
  CANCELED: "Canceled",
  EXPIRED: "Expired",
  FREE_ACCESS: "Free access",
  NONE: "No subscription",
};

export function userPlanLabel(user: Pick<UserRow, "planId" | "interval" | "unlimited" | "status">) {
  if (user.unlimited) return "Unlimited";
  if (!user.planId) return "—";
  const name = PLANS[user.planId].name;
  if (user.status === "FREE_ACCESS") return `${name} · free access`;
  if (!user.interval) return name;
  return `${name} · ${user.interval === "YEAR" ? "Yearly" : "Monthly"}`;
}

const CSV_COLUMNS = [
  "ID",
  "Email",
  "Name",
  "Email verified",
  "Admin",
  "Plan",
  "Status",
  "Weekly usage %",
  "Storage used (bytes)",
  "Storage quota (bytes)",
  "Signed up (UTC)",
  "Last active (UTC)",
  "Whop user ID",
  "Whop member ID",
];

function csvCell(value: string) {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function usersCsv(users: UserRow[]) {
  const lines = [CSV_COLUMNS.join(",")];
  for (const user of users) {
    lines.push(
      [
        user.id,
        user.email,
        user.name,
        user.emailVerified ? "yes" : "no",
        user.admin ? "yes" : "no",
        userPlanLabel(user),
        USER_STATUS_LABELS[user.status],
        user.usageShare === null ? "" : (user.usageShare * 100).toFixed(2),
        user.storageUsedBytes.toString(),
        user.storageQuotaBytes?.toString() ?? "",
        user.createdAt.toISOString(),
        user.lastActiveAt?.toISOString() ?? "",
        user.whopUserId ?? "",
        user.whopMemberId ?? "",
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return `﻿${lines.join("\r\n")}\r\n`;
}
