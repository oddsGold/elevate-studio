import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Download, Eye } from "lucide-react";
import {
  DEFAULT_USER_PAGE_SIZE,
  DEFAULT_USER_SORT,
  listUsers,
  NEAR_LIMIT_SHARE,
  parseUserQuery,
  USER_PAGE_SIZES,
  USER_STATUS_LABELS,
  userPlanLabel,
  userQueryParams,
  type UserListQuery,
  type UserRow,
} from "@/server/modules/admin-users";
import { PLAN_IDS, PLANS } from "@/shared/constants/plans";
import { formatBytes } from "@/shared/lib/format";
import PageBreadcrumb from "@admin/components/common/PageBreadCrumb";
import CrudPagination from "@admin/components/crud/CrudPagination";
import CrudTable from "@admin/components/crud/CrudTable";
import CrudToolbar from "@admin/components/crud/CrudToolbar";
import type { CrudColumn, FilterField } from "@admin/components/crud/types";
import Badge from "@admin/components/ui/badge/Badge";
import { TableSkeleton } from "@admin/components/ui/skeleton/PageSkeletons";
import { STATUS_COLORS } from "@admin/components/users/status";
import { can, requireAdmin } from "@admin/server/session";

export const metadata: Metadata = { title: "Users" };

const FILTERS: FilterField[] = [
  {
    key: "plan",
    label: "Plan",
    type: "multiselect",
    options: [
      ...PLAN_IDS.map((plan) => ({ value: plan, label: PLANS[plan].name })),
      { value: "NONE", label: "No plan" },
    ],
  },
  {
    key: "status",
    label: "Status",
    type: "multiselect",
    options: Object.entries(USER_STATUS_LABELS).map(([value, label]) => ({ value, label })),
  },
  { key: "from", label: "Signed up from", type: "date" },
  { key: "to", label: "Signed up to", type: "date" },
  { key: "near", label: `Weekly usage at ${NEAR_LIMIT_SHARE * 100}% or more`, type: "flag" },
  { key: "over", label: "Storage over the plan", type: "flag" },
  { key: "blocked", label: "Blocked", type: "flag" },
];

const COLUMNS: CrudColumn[] = [
  { label: "User" },
  { label: "Plan" },
  { label: "Status" },
  { label: "This week", sort: "usage" },
  { label: "Storage", sort: "storage" },
  { label: "Signed up", sort: "created" },
  { label: "Last active", sort: "active" },
  { label: "", className: "w-16" },
];

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

function usageText(user: UserRow) {
  if (user.unlimited) return { text: "No limit", warn: false };
  if (user.usageShare === null) return { text: "—", warn: false };
  const percent = user.usageShare * 100;
  const text = percent > 0 && percent < 1 ? "<1%" : `${Math.floor(percent)}%`;
  return { text, warn: user.usageShare >= NEAR_LIMIT_SHARE };
}

function UserCells({ user }: { user: UserRow }) {
  const usage = usageText(user);
  const over = user.storageQuotaBytes !== null && user.storageUsedBytes > user.storageQuotaBytes;
  return (
    <tr className="group relative cursor-pointer hover:bg-gray-50 dark:hover:bg-white/[0.02]">
      <td className="px-5 py-4">
        <Link
          href={`/users/${user.id}`}
          className="text-theme-sm group-hover:text-brand-500 dark:group-hover:text-brand-400 block font-medium text-gray-800 before:absolute before:inset-0 dark:text-white/90"
        >
          {user.email}
        </Link>
        <span className="text-theme-xs flex flex-wrap items-center gap-1.5 text-gray-500 dark:text-gray-400">
          {user.name && <span>{user.name}</span>}
          {!user.emailVerified && <span>Email not verified</span>}
          {user.blocked && (
            <Badge size="sm" color="error">
              Blocked
            </Badge>
          )}
          {user.admin && (
            <Badge size="sm" color="primary">
              Admin
            </Badge>
          )}
        </span>
      </td>
      <td className="text-theme-sm px-5 py-4 whitespace-nowrap text-gray-800 dark:text-white/90">
        {userPlanLabel(user)}
      </td>
      <td className="px-5 py-4">
        <Badge size="sm" color={STATUS_COLORS[user.status]}>
          {USER_STATUS_LABELS[user.status]}
        </Badge>
      </td>
      <td
        className={`text-theme-sm px-5 py-4 whitespace-nowrap ${
          usage.warn ? "text-error-600 dark:text-error-500" : "text-gray-500 dark:text-gray-400"
        }`}
      >
        {usage.text}
      </td>
      <td
        className={`text-theme-sm px-5 py-4 whitespace-nowrap ${
          over ? "text-error-600 dark:text-error-500" : "text-gray-500 dark:text-gray-400"
        }`}
      >
        {formatBytes(Number(user.storageUsedBytes))}
        {user.storageQuotaBytes !== null && ` of ${formatBytes(Number(user.storageQuotaBytes))}`}
      </td>
      <td className="text-theme-sm px-5 py-4 whitespace-nowrap text-gray-500 dark:text-gray-400">
        {dateFormat.format(user.createdAt)}
      </td>
      <td className="text-theme-sm px-5 py-4 whitespace-nowrap text-gray-500 dark:text-gray-400">
        {user.lastActiveAt ? dateFormat.format(user.lastActiveAt) : "Never"}
      </td>
      <td className="px-5 py-4 text-end">
        <Link
          href={`/users/${user.id}`}
          title="View details"
          aria-label={`View details of ${user.email}`}
          className="group-hover:border-brand-500 group-hover:text-brand-500 relative z-10 inline-flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 text-gray-500 dark:border-gray-700 dark:text-gray-400"
        >
          <Eye className="h-4 w-4" />
        </Link>
      </td>
    </tr>
  );
}

async function UsersTable({ query }: { query: UserListQuery }) {
  const { users, total, page, pages, pageSize } = await listUsers(query);
  const params = userQueryParams({ ...query, page });

  return (
    <>
      <CrudTable
        columns={COLUMNS}
        sort={query.sort ?? DEFAULT_USER_SORT}
        defaultSort={DEFAULT_USER_SORT}
        path="/users"
        params={params}
        empty="No users match these filters."
      >
        {users.map((user) => (
          <UserCells key={user.id} user={user} />
        ))}
      </CrudTable>
      <CrudPagination
        path="/users"
        params={params}
        page={page}
        pages={pages}
        pageSize={pageSize}
        total={total}
        shown={users.length}
      />
    </>
  );
}

export default async function UsersPage({ searchParams }: PageProps<"/users">) {
  const admin = await requireAdmin("users.view");
  const params = await searchParams;
  const query = parseUserQuery(params);
  const exportParams = userQueryParams({ ...query, page: undefined, pageSize: undefined });
  const exportHref = `/users/export${exportParams.size ? `?${exportParams}` : ""}`;

  return (
    <>
      <PageBreadcrumb breadcrumbs={[{ title: "Dashboard", href: "/" }, { title: "Users" }]} />
      {params.deleted === "1" && (
        <p className="border-success-500 bg-success-50 text-success-600 dark:border-success-500/30 dark:bg-success-500/15 dark:text-success-500 mb-6 rounded-lg border px-4 py-3 text-sm">
          The account and its files were deleted.
        </p>
      )}
      <div className="rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]">
        <CrudToolbar
          fields={FILTERS}
          pageSize={query.pageSize ?? DEFAULT_USER_PAGE_SIZE}
          pageSizes={USER_PAGE_SIZES}
          defaultPageSize={DEFAULT_USER_PAGE_SIZE}
          searchPlaceholder="Email, name, user or Whop ID"
          actions={
            can(admin, "users.export") && (
              <a
                href={exportHref}
                className="text-theme-sm shadow-theme-xs bg-brand-500 hover:bg-brand-600 inline-flex items-center gap-2 rounded-lg px-4 py-2.5 font-medium text-white"
              >
                <Download className="h-4 w-4" />
                Export CSV
              </a>
            )
          }
        />
        <Suspense
          key={userQueryParams(query).toString()}
          fallback={
            <div className="border-t border-gray-100 dark:border-white/[0.05]">
              <TableSkeleton columns={COLUMNS.length} bare />
            </div>
          }
        >
          <UsersTable query={query} />
        </Suspense>
      </div>
    </>
  );
}
