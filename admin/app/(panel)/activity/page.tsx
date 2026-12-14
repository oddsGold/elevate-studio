import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { auditActors, listAuditEntries, type AuditFilters } from "@/server/modules/admin-audit";
import ActivityFilters from "@admin/components/activity/ActivityFilters";
import ActivityTable from "@admin/components/activity/ActivityTable";
import { activityRow, pagerLinkClass } from "@admin/components/activity/rows";
import PageBreadcrumb from "@admin/components/common/PageBreadCrumb";
import { TableSkeleton } from "@admin/components/ui/skeleton/PageSkeletons";
import { requireAdmin } from "@admin/server/session";

export const metadata: Metadata = { title: "Activity" };

const FILTER_KEYS = ["actor", "action", "from", "to", "q"] as const;

function pageLink(filters: Record<string, string>, page: number) {
  const query = new URLSearchParams({ ...filters, ...(page > 1 && { page: String(page) }) });
  const text = query.toString();
  return text ? `/activity?${text}` : "/activity";
}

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

  const rows = entries.map(activityRow);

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
              <Link href={pageLink(filters, page - 1)} className={pagerLinkClass}>
                Newer
              </Link>
            )}
            {page < pages && (
              <Link href={pageLink(filters, page + 1)} className={pagerLinkClass}>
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
