"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { AUDIT_ACTIONS } from "@/server/modules/admin-audit/catalog";
import FormError from "@admin/components/auth/FormError";
import ConfirmDialog from "@admin/components/common/ConfirmDialog";
import ReasonField from "@admin/components/common/ReasonField";
import InputField from "@admin/components/form/InputField";
import Select from "@admin/components/form/Select";
import Badge from "@admin/components/ui/badge/Badge";
import Button from "@admin/components/ui/button/Button";
import { Modal } from "@admin/components/ui/modal/Modal";
import { resetTwoFactorAction } from "@admin/app/actions/account";
import { addAdminAction, removeAdminAction, setAdminRoleAction } from "@admin/app/actions/team";

export type AdminRow = {
  id: string;
  name: string;
  email: string;
  roleId: string | null;
  roleName: string | null;
  twoFactorEnabled: boolean;
  emailVerified: boolean;
  hasPassword: boolean;
  registeredOn: string;
};

export type RoleOption = { id: string; name: string };

type Pending =
  | { kind: "role"; admin: AdminRow; roleId: string }
  | { kind: "remove"; admin: AdminRow }
  | { kind: "twoFactor"; admin: AdminRow }
  | null;

export default function AdminsManager({
  admins,
  roles,
  currentAdminId,
}: {
  admins: AdminRow[];
  roles: RoleOption[];
  currentAdminId: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [adding, setAdding] = useState(false);
  const [email, setEmail] = useState("");
  const [roleId, setRoleId] = useState("");
  const [addReason, setAddReason] = useState("");
  const [addError, setAddError] = useState<string | null>(null);

  const roleOptions = roles.map((role) => ({ value: role.id, label: role.name }));
  const roleName = (id: string) => roles.find((role) => role.id === id)?.name ?? "";

  const run = (task: () => Promise<{ ok: true } | { ok: false; error: string }>, done: string) => {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const result = await task();
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setNotice(done);
      router.refresh();
    });
  };

  const confirm = (reason: string) => {
    if (!pending) return;
    const current = pending;
    setPending(null);
    if (current.kind === "role") {
      run(
        () => setAdminRoleAction(current.admin.id, current.roleId, reason),
        `${current.admin.email} is now ${roleName(current.roleId)}.`,
      );
    } else if (current.kind === "twoFactor") {
      run(
        () => resetTwoFactorAction(current.admin.id, reason),
        `Two-factor authentication of ${current.admin.email} was reset. They set it up again at the next sign-in.`,
      );
    } else {
      run(
        () => removeAdminAction(current.admin.id, reason),
        `${current.admin.email} is no longer an admin.`,
      );
    }
  };

  const closeAdd = () => {
    setAdding(false);
    setEmail("");
    setRoleId("");
    setAddReason("");
    setAddError(null);
  };

  const add = () => {
    setAddError(null);
    if (!email.trim()) {
      setAddError("Enter the email of an existing account.");
      return;
    }
    if (!roleId) {
      setAddError("Choose a role.");
      return;
    }
    startTransition(async () => {
      const result = await addAdminAction(email, roleId, addReason);
      if (!result.ok) {
        setAddError(result.error);
        return;
      }
      const notes = [
        ...(result.data.emailVerified ? [] : ["their email is not verified yet"]),
        ...(result.data.hasPassword
          ? []
          : ['they have no password yet — they set one with "Forgot password?"']),
      ];
      closeAdd();
      setError(null);
      setNotice(
        `${result.data.email} is now an admin (${roleName(roleId)}).${
          notes.length ? ` Note: ${notes.join("; ")}.` : ""
        }`,
      );
      router.refresh();
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-500 dark:text-gray-400">
          People who can sign in to the admin panel. Only owners see this page.
        </p>
        <Button size="sm" startIcon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>
          Add admin
        </Button>
      </div>

      <FormError message={error} />
      {notice && (
        <p className="border-success-500 bg-success-50 text-success-600 dark:border-success-500/30 dark:bg-success-500/15 dark:text-success-500 rounded-lg border px-4 py-3 text-sm">
          {notice}
        </p>
      )}

      <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]">
        <table className="w-full min-w-[720px]">
          <thead className="border-b border-gray-100 dark:border-gray-800">
            <tr>
              {["Admin", "Role", "Sign-in", "Registered", ""].map((title) => (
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
            {admins.map((admin) => (
              <tr key={admin.id}>
                <td className="px-5 py-4">
                  <span className="text-theme-sm block font-medium text-gray-800 dark:text-white/90">
                    {admin.name || admin.email}
                  </span>
                  {admin.name && (
                    <span className="text-theme-xs block text-gray-500 dark:text-gray-400">
                      {admin.email}
                    </span>
                  )}
                  {admin.id === currentAdminId && (
                    <span className="text-theme-xs text-gray-500 dark:text-gray-400">You</span>
                  )}
                </td>
                <td className="w-56 px-5 py-4">
                  <Select
                    options={roleOptions}
                    value={admin.roleId ?? ""}
                    disabled={isPending}
                    onChange={(value) =>
                      value !== admin.roleId && setPending({ kind: "role", admin, roleId: value })
                    }
                  />
                </td>
                <td className="px-5 py-4">
                  <div className="flex flex-wrap gap-1.5">
                    <Badge size="sm" color={admin.twoFactorEnabled ? "success" : "warning"}>
                      {admin.twoFactorEnabled ? "2FA on" : "2FA not set up"}
                    </Badge>
                    {!admin.hasPassword && (
                      <Badge size="sm" color="warning">
                        No password
                      </Badge>
                    )}
                    {!admin.emailVerified && (
                      <Badge size="sm" color="error">
                        Email not verified
                      </Badge>
                    )}
                  </div>
                </td>
                <td className="text-theme-sm px-5 py-4 text-gray-500 dark:text-gray-400">
                  {admin.registeredOn}
                </td>
                <td className="px-5 py-4 text-end">
                  <div className="flex justify-end gap-2">
                    {admin.twoFactorEnabled && admin.id !== currentAdminId && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isPending}
                        onClick={() => setPending({ kind: "twoFactor", admin })}
                      >
                        Reset 2FA
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isPending}
                      onClick={() => setPending({ kind: "remove", admin })}
                    >
                      Remove
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={pending?.kind === "role"}
        title="Change the role?"
        description={
          pending?.kind === "role" &&
          `${pending.admin.email} will have the ${roleName(pending.roleId)} role. It takes effect right away.`
        }
        confirmText="Change role"
        reason={AUDIT_ACTIONS["admin.setRole"].reason}
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      />

      <ConfirmDialog
        open={pending?.kind === "remove"}
        title="Remove this admin?"
        description={
          pending?.kind === "remove" &&
          `${pending.admin.email} will be signed out of the admin panel and won't be able to sign in again. Their account on the platform stays as it is.`
        }
        confirmText="Remove admin"
        reason={AUDIT_ACTIONS["admin.remove"].reason}
        variant="danger"
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      />

      <ConfirmDialog
        open={pending?.kind === "twoFactor"}
        title="Reset two-factor authentication?"
        description={
          pending?.kind === "twoFactor" &&
          `Do this only when ${pending.admin.email} lost both the phone and the backup codes, and you checked it's really them. They are signed out of the admin panel and set up a new authenticator at the next sign-in.`
        }
        confirmText="Reset 2FA"
        reason={AUDIT_ACTIONS["admin.resetTwoFactor"].reason}
        variant="danger"
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      />

      <Modal isOpen={adding} onClose={closeAdd} className="m-4 max-w-[500px]">
        <form
          className="rounded-2xl bg-white p-6 lg:p-8 dark:bg-gray-900"
          onSubmit={(event) => {
            event.preventDefault();
            add();
          }}
        >
          <h4 className="text-xl font-semibold text-gray-800 dark:text-white/90">Add admin</h4>
          <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
            The person needs an account on the platform with this email.
          </p>
          <div className="mt-6 space-y-5">
            <InputField
              id="admin-email"
              type="email"
              label="Email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoFocus
            />
            <Select
              id="admin-role"
              label="Role"
              options={roleOptions}
              value={roleId}
              onChange={setRoleId}
            />
            <ReasonField
              id="admin-reason"
              rule={AUDIT_ACTIONS["admin.add"].reason}
              value={addReason}
              onChange={setAddReason}
            />
            <FormError message={addError} />
          </div>
          <div className="mt-8 flex items-center justify-end gap-3">
            <Button size="sm" variant="outline" type="button" onClick={closeAdd}>
              Cancel
            </Button>
            <Button size="sm" type="submit" disabled={isPending}>
              {isPending ? "Adding..." : "Add admin"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
