import { USER_STATUS_LABELS, userPlanLabel } from "@/server/modules/admin-users";
import type { UserCard } from "@/server/modules/admin-users/card";
import Badge from "@admin/components/ui/badge/Badge";
import { STATUS_COLORS } from "@admin/components/users/status";

function Id({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <span className="text-theme-xs text-gray-500 dark:text-gray-400">
      {label} <code className="text-gray-700 dark:text-gray-300">{value}</code>
    </span>
  );
}

export default function UserHeader({ user }: { user: UserCard }) {
  return (
    <div className="rounded-2xl border border-gray-200 bg-white px-6 py-5 dark:border-gray-800 dark:bg-white/[0.03]">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold break-all text-gray-800 dark:text-white/90">
            {user.email}
          </h2>
          <div className="text-theme-sm mt-1 flex flex-wrap items-center gap-2 text-gray-500 dark:text-gray-400">
            {user.name && <span>{user.name}</span>}
            {user.blocked && (
              <Badge size="sm" color="error">
                Blocked
              </Badge>
            )}
            {!user.emailVerified && (
              <Badge size="sm" color="warning">
                Email not verified
              </Badge>
            )}
            {user.admin && (
              <Badge size="sm" color="primary">
                Admin{user.adminRoleName ? ` · ${user.adminRoleName}` : ""}
              </Badge>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-theme-sm font-medium text-gray-800 dark:text-white/90">
            {userPlanLabel(user)}
          </span>
          <Badge size="sm" color={STATUS_COLORS[user.status]}>
            {USER_STATUS_LABELS[user.status]}
          </Badge>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1">
        <Id label="ID" value={user.id} />
        <Id label="Whop user" value={user.whopUserId} />
        <Id label="Whop member" value={user.whopMemberId} />
      </div>
    </div>
  );
}
