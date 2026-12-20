export const PERMISSION_GROUPS = [
  {
    name: "Overview",
    permissions: [{ key: "dashboard.view", label: "See the dashboard" }],
  },
  {
    name: "Processing",
    permissions: [
      { key: "processing.view", label: "See processing time, errors and cost by user" },
    ],
  },
  {
    name: "Users",
    permissions: [
      { key: "users.view", label: "See users and their details" },
      { key: "users.export", label: "Export users to CSV" },
      { key: "users.notes", label: "Write notes about a user" },
    ],
  },
  {
    name: "Projects",
    permissions: [
      { key: "projects.view", label: "See projects and their files" },
      { key: "projects.download", label: "Download users' files" },
      { key: "projects.delete", label: "Delete projects and files" },
    ],
  },
  {
    name: "Usage and access",
    permissions: [
      { key: "usage.adjust", label: "Correct the weekly usage" },
      { key: "usage.freeReset", label: "Give a free usage reset" },
      { key: "access.manage", label: "Give and take free access" },
    ],
  },
  {
    name: "Account",
    permissions: [
      { key: "account.verifyEmail", label: "Mark the email as verified" },
      { key: "account.passwordReset", label: "Send a password reset email" },
      { key: "account.signOut", label: "Sign the user out of all devices" },
      { key: "account.block", label: "Block and unblock" },
      { key: "account.changeEmail", label: "Change the user's email" },
      { key: "account.delete", label: "Delete the account with its files" },
    ],
  },
  {
    name: "Billing",
    permissions: [
      { key: "billing.retry", label: "Retry a failed payment" },
      {
        key: "billing.cancelAtPeriodEnd",
        label: "Cancel a subscription at the end of the period",
      },
      { key: "billing.cancelNow", label: "Cancel a subscription right away" },
      { key: "billing.refund", label: "Refund a payment" },
    ],
  },
  {
    name: "Activity",
    permissions: [{ key: "audit.view", label: "See the admin activity log" }],
  },
  {
    name: "System",
    permissions: [{ key: "system.switches", label: "Turn emergency switches on and off" }],
  },
] as const;

export type Permission = (typeof PERMISSION_GROUPS)[number]["permissions"][number]["key"];

export const PERMISSIONS: readonly Permission[] = PERMISSION_GROUPS.flatMap((group) =>
  group.permissions.map((permission) => permission.key),
);

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}

export function knownPermissions(values: readonly string[]): Permission[] {
  return PERMISSIONS.filter((permission) => values.includes(permission));
}
