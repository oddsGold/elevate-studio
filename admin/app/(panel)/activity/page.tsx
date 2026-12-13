import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { auditActors, listAuditEntries, type AuditFilters } from "@/server/modules/admin-audit";
import { auditActionLabel } from "@/server/modules/admin-audit/catalog";
import ActivityFilters from "@admin/components/activity/ActivityFilters";
import ActivityTable, { type ActivityRow } from "@admin/components/activity/ActivityTable";
import PageBreadcrumb from "@admin/components/common/PageBreadCrumb";
import { TableSkeleton } from "@admin/components/ui/skeleton/PageSkeletons";
import { requireAdmin } from "@admin/server/session";

export const metadata: Metadata = { title: "Activity" };

const dateTimeFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

const FILTER_KEYS = ["actor", "action", "from", "to", "q"] as const;

function pageLink(filters: Record<string, string>, page: number) {
  const query = new URLSearchParams({ ...filters, ...(page > 1 && { page: String(page) }) });
  const text = query.toString();
  return text ? `/activity?${text}` : "/activity";
}

const linkClass =
  "inline-flex items-center justify-center rounded-lg bg-white px-4 py-2.5 text-sm text-gray-700 ring-1 ring-gray-300 transition ring-inset hover:bg-gray-50 dark:bg-gray-800 dark:text-gray-400 dark:ring-gray-700 dark:hover:bg-white/[0.03] dark:hover:text-gray-300";

async function ActivityEntries({
  filters,
  requestedPage,
}: {
  filters: Record<string, string>;
  requestedPage: number;
}) {
  const { entries, total, page, pages } = await listAuditEntries({
    ...(filters as AuditFilters),
    page: requestedPage,
  });

  const rows: ActivityRow[] = entries.map((entry) => ({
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
  }));

  return (
    <>
      <ActivityTable rows={rows} />
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-gray-500 dark:text-gray-400">
        <span>
          {total === 1 ? "1 entry" : `${total} entries`}
          {pages > 1 && ` · page ${page} of ${pages}`}
        </span>
        {pages > 1 && (
          <div className="flex gap-2">
            {page > 1 && (
              <Link href={pageLink(filters, page - 1)} className={linkClass}>
                Newer
              </Link>
            )}
            {page < pages && (
              <Link href={pageLink(filters, page + 1)} className={linkClass}>
                Older
              </Link>
            )}
          </div>
        )}
      </div>
    </>
  );
}

export default async function ActivityPage({ searchParams }: PageProps<"/activity">) {
  await requireAdmin("audit.view");
  const params = await searchParams;
  const filters: Record<string, string> = {};
  for (const key of FILTER_KEYS) {
    const value = params[key];
    if (typeof value === "string" && value.trim()) filters[key] = value.trim();
  }
  const requestedPage = Number(typeof params.page === "string" ? params.page : 1) || 1;
  const actors = await auditActors();

  return (
    <>
      <PageBreadcrumb breadcrumbs={[{ title: "Dashboard", href: "/" }, { title: "Activity" }]} />
      <div className="space-y-4">
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Everything admins did in the admin panel, newest first. Entries can&apos;t be changed or
          deleted.
        </p>
        <ActivityFilters actors={actors} values={filters} />
        <Suspense key={pageLink(filters, requestedPage)} fallback={<TableSkeleton columns={6} />}>
          <ActivityEntries filters={filters} requestedPage={requestedPage} />
        </Suspense>
      </div>
    </>
  );
}
