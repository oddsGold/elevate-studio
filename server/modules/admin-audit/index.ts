import "server-only";
import { prisma, type Db } from "@/server/db";
import type { AdminActorKind, Prisma } from "@/server/generated/prisma/client";
import { badRequest } from "@/server/http/errors";
import {
  AUDIT_ACTIONS,
  AUDIT_GROUPS,
  isAuditAction,
  REASON_MAX_LENGTH,
  type AuditAction,
  type ReasonRule,
} from "./catalog";

export type { Db };

export type AuditActor = {
  kind: AdminActorKind;
  id?: string | null;
  email?: string | null;
  name?: string;
  role?: string | null;
};

export type AuditTarget = { type: "user" | "role" | "switch"; id: string; label: string };

export type AuditRequest = { ipAddress: string | null; userAgent: string | null };

export type AuditDetails = Prisma.InputJsonObject;

export const SCRIPT_ACTOR: AuditActor = { kind: "SCRIPT", name: "Command line" };

export const AUDIT_PAGE_SIZE = 50;

export function requestInfo(headers?: Headers | null): AuditRequest {
  const forwarded = headers?.get("x-forwarded-for")?.split(",")[0]?.trim();
  return {
    ipAddress: forwarded || headers?.get("x-real-ip") || null,
    userAgent: headers?.get("user-agent")?.slice(0, 500) || null,
  };
}

export function auditReason(action: AuditAction, reason?: string | null) {
  const rule = AUDIT_ACTIONS[action].reason as ReasonRule;
  const text = reason?.trim() ?? "";
  if (rule === "none") return null;
  if (rule === "required" && !text) throw badRequest("Enter a reason");
  if (text.length > REASON_MAX_LENGTH) {
    throw badRequest(`The reason must be at most ${REASON_MAX_LENGTH} characters`);
  }
  return text || null;
}

export async function recordAudit(
  db: Db,
  entry: {
    actor: AuditActor;
    action: AuditAction;
    target?: AuditTarget;
    reason?: string | null;
    details?: AuditDetails;
    request?: AuditRequest;
  },
) {
  await db.adminAuditEntry.create({
    data: {
      actorKind: entry.actor.kind,
      actorId: entry.actor.id ?? null,
      actorEmail: entry.actor.email ?? null,
      actorName: entry.actor.name ?? "",
      actorRole: entry.actor.role ?? null,
      action: entry.action,
      targetType: entry.target?.type ?? null,
      targetId: entry.target?.id ?? null,
      targetLabel: entry.target?.label ?? null,
      reason: entry.reason ?? null,
      details: entry.details,
      ipAddress: entry.request?.ipAddress ?? null,
      userAgent: entry.request?.userAgent ?? null,
    },
  });
}

export type AuditFilters = {
  actor?: string;
  action?: string;
  from?: string;
  to?: string;
  q?: string;
  userId?: string;
  page?: number;
};

const DAY = 24 * 60 * 60 * 1000;

function dayStart(value: string | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function actorWhere(actor: string | undefined): Prisma.AdminAuditEntryWhereInput {
  if (!actor) return {};
  if (actor === "SCRIPT") return { actorKind: "SCRIPT" };
  const [kind, ...rest] = actor.split(":");
  const id = rest.join(":");
  if (kind !== "ADMIN" || !id) return {};
  return { actorKind: "ADMIN", actorId: id };
}

function actionWhere(action: string | undefined): Prisma.AdminAuditEntryWhereInput {
  if (!action) return {};
  if (action.startsWith("group:")) {
    const group = action.slice("group:".length);
    const actions = Object.entries(AUDIT_ACTIONS)
      .filter(([, value]) => value.group === group)
      .map(([key]) => key);
    return (AUDIT_GROUPS as readonly string[]).includes(group) ? { action: { in: actions } } : {};
  }
  return isAuditAction(action) ? { action } : {};
}

export function auditWhere(filters: AuditFilters): Prisma.AdminAuditEntryWhereInput {
  const from = dayStart(filters.from);
  const to = dayStart(filters.to);
  const q = filters.q?.trim();
  return {
    ...(filters.userId && { targetType: "user", targetId: filters.userId }),
    ...actorWhere(filters.actor),
    ...actionWhere(filters.action),
    ...((from || to) && {
      createdAt: {
        ...(from && { gte: from }),
        ...(to && { lt: new Date(to.getTime() + DAY) }),
      },
    }),
    ...(q && {
      OR: [
        { actorEmail: { contains: q, mode: "insensitive" } },
        { actorName: { contains: q, mode: "insensitive" } },
        { targetLabel: { contains: q, mode: "insensitive" } },
        { reason: { contains: q, mode: "insensitive" } },
      ],
    }),
  };
}

export async function listAuditEntries(filters: AuditFilters) {
  const where = auditWhere(filters);
  const total = await prisma.adminAuditEntry.count({ where });
  const pages = Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.floor(filters.page ?? 1)), pages);
  const entries = await prisma.adminAuditEntry.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * AUDIT_PAGE_SIZE,
    take: AUDIT_PAGE_SIZE,
  });
  return { entries, total, page, pages };
}

export async function auditActors() {
  const rows = await prisma.adminAuditEntry.groupBy({
    by: ["actorKind", "actorId", "actorEmail", "actorName"],
    _max: { createdAt: true },
    orderBy: { _max: { createdAt: "desc" } },
  });
  const actors = new Map<string, { value: string; label: string }>();
  for (const row of rows) {
    const value = row.actorKind === "SCRIPT" ? "SCRIPT" : `ADMIN:${row.actorId}`;
    if (actors.has(value)) continue;
    actors.set(value, { value, label: row.actorEmail || row.actorName || value });
  }
  return [...actors.values()];
}
