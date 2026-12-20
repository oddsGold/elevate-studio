export type ReasonRule = "none" | "optional" | "required";

export const REASON_MAX_LENGTH = 500;

export const AUDIT_GROUPS = [
  "Sign-in",
  "Admins",
  "Roles",
  "Users",
  "Projects",
  "Usage and access",
  "Account",
  "Billing",
  "System",
] as const;

export const AUDIT_ACTIONS = {
  "auth.signIn": { label: "Signed in", group: "Sign-in", reason: "none" },
  "auth.twoFactorEnabled": {
    label: "Set up two-factor authentication",
    group: "Sign-in",
    reason: "none",
  },
  "auth.backupCodesRenewed": { label: "Got new backup codes", group: "Sign-in", reason: "none" },
  "auth.locked": { label: "Locked out after wrong codes", group: "Sign-in", reason: "none" },
  "auth.passwordReset": { label: "Reset the password", group: "Sign-in", reason: "none" },
  "admin.add": { label: "Added an admin", group: "Admins", reason: "optional" },
  "admin.setRole": { label: "Changed an admin's role", group: "Admins", reason: "optional" },
  "admin.remove": { label: "Removed an admin", group: "Admins", reason: "optional" },
  "admin.resetTwoFactor": {
    label: "Reset an admin's two-factor authentication",
    group: "Admins",
    reason: "required",
  },
  "role.create": { label: "Created a role", group: "Roles", reason: "none" },
  "role.update": { label: "Changed a role", group: "Roles", reason: "none" },
  "role.delete": { label: "Deleted a role", group: "Roles", reason: "optional" },
  "users.export": { label: "Exported users to CSV", group: "Users", reason: "none" },
  "users.note": { label: "Wrote a note", group: "Users", reason: "none" },
  "project.downloadFile": { label: "Downloaded a file", group: "Projects", reason: "none" },
  "project.deleteFile": { label: "Deleted a file", group: "Projects", reason: "required" },
  "project.delete": { label: "Deleted a project", group: "Projects", reason: "required" },
  "usage.adjust": {
    label: "Corrected the weekly usage",
    group: "Usage and access",
    reason: "required",
  },
  "usage.freeReset": {
    label: "Gave a free usage reset",
    group: "Usage and access",
    reason: "required",
  },
  "access.grant": { label: "Gave free access", group: "Usage and access", reason: "required" },
  "access.revoke": {
    label: "Took away free access",
    group: "Usage and access",
    reason: "required",
  },
  "account.verifyEmail": {
    label: "Marked the email as verified",
    group: "Account",
    reason: "required",
  },
  "account.changeEmail": { label: "Changed the email", group: "Account", reason: "required" },
  "account.passwordReset": {
    label: "Sent a password reset email",
    group: "Account",
    reason: "required",
  },
  "account.signOut": {
    label: "Signed the user out everywhere",
    group: "Account",
    reason: "required",
  },
  "account.block": { label: "Blocked the account", group: "Account", reason: "required" },
  "account.unblock": { label: "Unblocked the account", group: "Account", reason: "required" },
  "account.delete": {
    label: "Deleted the account with its files",
    group: "Account",
    reason: "required",
  },
  "billing.cancelAtPeriodEnd": {
    label: "Cancelled the subscription at the period end",
    group: "Billing",
    reason: "required",
  },
  "billing.resume": { label: "Resumed the subscription", group: "Billing", reason: "required" },
  "billing.cancelNow": {
    label: "Cancelled the subscription right away",
    group: "Billing",
    reason: "required",
  },
  "billing.refund": { label: "Refunded a payment", group: "Billing", reason: "required" },
  "billing.retry": { label: "Retried a failed payment", group: "Billing", reason: "required" },
  "system.switchOn": {
    label: "Turned on an emergency switch",
    group: "System",
    reason: "required",
  },
  "system.switchOff": {
    label: "Turned off an emergency switch",
    group: "System",
    reason: "required",
  },
} as const satisfies Record<
  string,
  { label: string; group: (typeof AUDIT_GROUPS)[number]; reason: ReasonRule }
>;

export type AuditAction = keyof typeof AUDIT_ACTIONS;

export function isAuditAction(value: string): value is AuditAction {
  return Object.hasOwn(AUDIT_ACTIONS, value);
}

export function auditActionLabel(action: string) {
  return isAuditAction(action) ? AUDIT_ACTIONS[action].label : action;
}
