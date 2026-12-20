"use client";

import { Fragment, useState } from "react";
import { ChevronDown } from "lucide-react";
import { PERMISSION_GROUPS } from "@/server/modules/admins/permissions";
import Badge from "@admin/components/ui/badge/Badge";

export type ActivityRow = {
  id: string;
  time: string;
  actorKind: "ADMIN" | "SCRIPT";
  actorName: string;
  actorEmail: string | null;
  actorRole: string | null;
  action: string;
  target: string | null;
  reason: string | null;
  details: Record<string, unknown> | null;
  ipAddress: string | null;
  userAgent: string | null;
};

const DETAIL_LABELS: Record<string, string> = {
  method: "Method",
  twoFactor: "Two-factor",
  role: "Role",
  name: "Name",
  description: "Description",
  permissions: "Permissions",
  permissionsAdded: "Permissions added",
  permissionsRemoved: "Permissions removed",
  filters: "Filters",
  rows: "Rows",
  change: "Change",
  usedAfter: "Used after",
  cleared: "Cleared",
  plan: "Plan",
  until: "Until",
  replaced: "Replaced",
  email: "Email",
  signedOut: "Signed out",
  grants: "Free access",
  membership: "Whop membership",
  payment: "Whop payment",
  refunded: "Refunded",
  for: "For",
  result: "Result",
  files: "Files deleted",
  freed: "Space freed",
  subscription: "Subscription",
  note: "Note for users",
  project: "Project",
  projectId: "Project ID",
  file: "File",
  size: "Size",
};

const PERMISSION_LABELS = new Map<string, string>(
  PERMISSION_GROUPS.flatMap((group) =>
    group.permissions.map((permission) => [permission.key, permission.label] as const),
  ),
);

function text(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (Array.isArray(value)) {
    return value.length
      ? value.map((item) => PERMISSION_LABELS.get(item) ?? text(item)).join(", ")
      : "—";
  }
  if (typeof value === "object") {
    const { from, to } = value as { from?: unknown; to?: unknown };
    if ("from" in value || "to" in value) return `${text(from)} → ${text(to)}`;
    return JSON.stringify(value);
  }
  return String(value);
}

function Actor({ row }: { row: ActivityRow }) {
  const title =
    row.actorKind === "ADMIN" ? row.actorEmail || row.actorName : row.actorName || "Unknown";
  return (
    <>
      <span className="text-theme-sm block font-medium text-gray-800 dark:text-white/90">
        {title}
      </span>
      {row.actorKind === "ADMIN" && row.actorEmail && row.actorName && (
        <span className="text-theme-xs block text-gray-500 dark:text-gray-400">
          {row.actorName}
        </span>
      )}
      {row.actorKind === "ADMIN" && row.actorRole && (
        <span className="mt-1 inline-block">
          <Badge size="sm" color="light">
            {row.actorRole}
          </Badge>
        </span>
      )}
    </>
  );
}

function Details({ row }: { row: ActivityRow }) {
  const items: [string, string][] = [
    ...(row.reason ? [["Reason", row.reason] as [string, string]] : []),
    ...Object.entries(row.details ?? {}).map(
      ([key, value]) => [DETAIL_LABELS[key] ?? key, text(value)] as [string, string],
    ),
    ["IP address", row.ipAddress ?? "—"],
    ["Browser", row.userAgent ?? "—"],
  ];
  return (
    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[180px_1fr]">
      {items.map(([label, value]) => (
        <Fragment key={label}>
          <dt className="text-theme-xs text-gray-500 dark:text-gray-400">{label}</dt>
          <dd className="text-theme-sm break-words text-gray-800 dark:text-white/90">{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

export default function ActivityTable({ rows }: { rows: ActivityRow[] }) {
  const [open, setOpen] = useState<string | null>(null);

  return (
    <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]">
      <table className="w-full min-w-[760px]">
        <thead className="border-b border-gray-100 dark:border-gray-800">
          <tr>
            {["Time", "Admin", "Action", "Target", "Reason", ""].map((title) => (
              <th
                key={title}
                className="text-theme-xs px-5 py-3 text-start font-medium text-gray-500 dark:text-gray-400"
              >
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
          {rows.length === 0 && (
            <tr>
              <td colSpan={6} className="px-5 py-10 text-center text-sm text-gray-500">
                No entries.
              </td>
            </tr>
          )}
          {rows.map((row) => (
            <Fragment key={row.id}>
              <tr
                className="cursor-pointer hover:bg-gray-50 dark:hover:bg-white/[0.02]"
                onClick={() => setOpen(open === row.id ? null : row.id)}
              >
                <td className="text-theme-sm px-5 py-4 whitespace-nowrap text-gray-500 dark:text-gray-400">
                  {row.time}
                </td>
                <td className="px-5 py-4">
                  <Actor row={row} />
                </td>
                <td className="text-theme-sm px-5 py-4 text-gray-800 dark:text-white/90">
                  {row.action}
                </td>
                <td className="text-theme-sm px-5 py-4 text-gray-500 dark:text-gray-400">
                  {row.target ?? "—"}
                </td>
                <td className="text-theme-sm max-w-[240px] truncate px-5 py-4 text-gray-500 dark:text-gray-400">
                  {row.reason ?? "—"}
                </td>
                <td className="px-5 py-4 text-end">
                  <ChevronDown
                    className={`inline h-4 w-4 text-gray-500 transition-transform ${
                      open === row.id ? "rotate-180" : ""
                    }`}
                  />
                </td>
              </tr>
              {open === row.id && (
                <tr className="bg-gray-50 dark:bg-white/[0.02]">
                  <td colSpan={6} className="px-5 py-4">
                    <Details row={row} />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
