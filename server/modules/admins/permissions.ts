export const PERMISSION_GROUPS = [
  {
    name: "Overview",
    permissions: [{ key: "dashboard.view", label: "See the dashboard" }],
  },
  {
    name: "Users",
    permissions: [
      { key: "users.view", label: "See users and their details" },
      { key: "users.export", label: "Export users to CSV", soon: true },
      { key: "users.notes", label: "Write notes about a user", soon: true },
    ],
  },
  {
    name: "Usage and access",
    permissions: [
      { key: "usage.adjust", label: "Correct the weekly usage", soon: true },
      { key: "usage.freeReset", label: "Give a free usage reset", soon: true },
      { key: "access.manage", label: "Give and take free access", soon: true },
    ],
  },
  {
    name: "Account",
    permissions: [
      { key: "account.verifyEmail", label: "Mark the email as verified", soon: true },
      { key: "account.passwordReset", label: "Send a password reset email", soon: true },
      { key: "account.signOut", label: "Sign the user out of all devices", soon: true },
      { key: "account.block", label: "Block and unblock", soon: true },
      { key: "account.changeEmail", label: "Change the user's email", soon: true },
      { key: "account.delete", label: "Delete the account with its files", soon: true },
    ],
  },
  {
    name: "Billing",
    permissions: [
      { key: "billing.retry", label: "Retry a failed payment", soon: true },
      {
        key: "billing.cancelAtPeriodEnd",
        label: "Cancel a subscription at the end of the period",
        soon: true,
      },
      { key: "billing.cancelNow", label: "Cancel a subscription right away", soon: true },
      { key: "billing.refund", label: "Refund a payment", soon: true },
    ],
  },
  {
    name: "Activity",
    permissions: [{ key: "audit.view", label: "See the admin activity log", soon: true }],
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
