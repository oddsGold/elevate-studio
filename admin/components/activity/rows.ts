import type { AdminAuditEntry } from "@/server/generated/prisma/client";
import { auditActionLabel } from "@/server/modules/admin-audit/catalog";
import type { ActivityRow } from "@admin/components/activity/ActivityTable";

const dateTimeFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export function activityRow(entry: AdminAuditEntry): ActivityRow {
  return {
    id: entry.id,
    time: `${dateTimeFormat.format(entry.createdAt)} UTC`,
    actorKind: entry.actorKind,
    actorName: entry.actorName,
    actorEmail: entry.actorEmail,
    actorRole: entry.actorRole,
    action: auditActionLabel(entry.action),
    target: entry.targetLabel,
    reason: entry.reason,
    details:
      entry.details && typeof entry.details === "object" && !Array.isArray(entry.details)
        ? (entry.details as Record<string, unknown>)
        : null,
    ipAddress: entry.ipAddress,
    userAgent: entry.userAgent,
  };
}

export const pagerLinkClass =
  "inline-flex items-center justify-center rounded-lg bg-white px-4 py-2.5 text-sm text-gray-700 ring-1 ring-gray-300 transition ring-inset hover:bg-gray-50 dark:bg-gray-800 dark:text-gray-400 dark:ring-gray-700 dark:hover:bg-white/[0.03] dark:hover:text-gray-300";
