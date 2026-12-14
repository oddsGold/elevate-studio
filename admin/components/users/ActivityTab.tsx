import Link from "next/link";
import { listAuditEntries } from "@/server/modules/admin-audit";
import ActivityTable from "@admin/components/activity/ActivityTable";
import { activityRow, pagerLinkClass } from "@admin/components/activity/rows";

function pageLink(userId: string, page: number) {
  return `/users/${userId}?tab=activity${page > 1 ? `&page=${page}` : ""}`;
}

export default async function ActivityTab({
  userId,
  requestedPage,
}: {
  userId: string;
  requestedPage: number;
}) {
  const { entries, total, page, pages } = await listAuditEntries({ userId, page: requestedPage });
  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-500 dark:text-gray-400">
        What admins did with this user, newest first.
      </p>
      <ActivityTable rows={entries.map(activityRow)} />
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-gray-500 dark:text-gray-400">
        <span>
          {total === 1 ? "1 entry" : `${total} entries`}
          {pages > 1 && ` · page ${page} of ${pages}`}
        </span>
        {pages > 1 && (
          <div className="flex gap-2">
            {page > 1 && (
              <Link href={pageLink(userId, page - 1)} className={pagerLinkClass}>
                Newer
              </Link>
            )}
            {page < pages && (
              <Link href={pageLink(userId, page + 1)} className={pagerLinkClass}>
                Older
              </Link>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
