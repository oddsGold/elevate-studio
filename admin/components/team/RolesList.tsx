"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { AUDIT_ACTIONS } from "@/server/modules/admin-audit/catalog";
import FormError from "@admin/components/auth/FormError";
import ConfirmDialog from "@admin/components/common/ConfirmDialog";
import Badge from "@admin/components/ui/badge/Badge";
import Button from "@admin/components/ui/button/Button";
import { deleteRoleAction } from "@admin/app/actions/team";

export type RoleRow = {
  id: string;
  name: string;
  description: string;
  builtIn: boolean;
  permissions: number;
  admins: number;
};

export default function RolesList({ roles, total }: { roles: RoleRow[]; total: number }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<RoleRow | null>(null);

  const remove = (reason: string) => {
    if (!removing) return;
    const role = removing;
    setRemoving(null);
    setError(null);
    startTransition(async () => {
      const result = await deleteRoleAction(role.id, reason);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.refresh();
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-500 dark:text-gray-400">
          A role is a set of permissions. Give it to admins on the Admins page.
        </p>
        <Link
          href="/roles/new"
          className="bg-brand-500 shadow-theme-xs hover:bg-brand-600 inline-flex items-center justify-center gap-2 rounded-lg px-4 py-3 text-sm text-white transition"
        >
          <Plus className="h-4 w-4" />
          New role
        </Link>
      </div>

      <FormError message={error} />

      <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]">
        <table className="w-full min-w-[640px]">
          <thead className="border-b border-gray-100 dark:border-gray-800">
            <tr>
              {["Role", "Permissions", "Admins", ""].map((title) => (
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
            {roles.map((role) => (
              <tr key={role.id}>
                <td className="px-5 py-4">
                  <Link
                    href={`/roles/${role.id}`}
                    className="text-theme-sm hover:text-brand-500 font-medium text-gray-800 dark:text-white/90"
                  >
                    {role.name}
                  </Link>
                  {role.description && (
                    <span className="text-theme-xs mt-0.5 block text-gray-500 dark:text-gray-400">
                      {role.description}
                    </span>
                  )}
                </td>
                <td className="px-5 py-4">
                  {role.builtIn ? (
                    <Badge size="sm" color="primary">
                      All, including roles and admins
                    </Badge>
                  ) : (
                    <span className="text-theme-sm text-gray-500 dark:text-gray-400">
                      {role.permissions} of {total}
                    </span>
                  )}
                </td>
                <td className="text-theme-sm px-5 py-4 text-gray-500 dark:text-gray-400">
                  {role.admins}
                </td>
                <td className="px-5 py-4 text-end">
                  {role.builtIn ? (
                    <span className="text-theme-xs text-gray-500 dark:text-gray-400">Built in</span>
                  ) : (
                    <div className="flex justify-end gap-2">
                      <Link
                        href={`/roles/${role.id}`}
                        className="inline-flex items-center justify-center rounded-lg bg-white px-4 py-3 text-sm text-gray-700 ring-1 ring-gray-300 transition ring-inset hover:bg-gray-50 dark:bg-gray-800 dark:text-gray-400 dark:ring-gray-700 dark:hover:bg-white/[0.03] dark:hover:text-gray-300"
                      >
                        Edit
                      </Link>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isPending}
                        onClick={() => setRemoving(role)}
                      >
                        Delete
                      </Button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={removing !== null}
        title="Delete this role?"
        description={removing && `The ${removing.name} role will be deleted.`}
        confirmText="Delete role"
        reason={AUDIT_ACTIONS["role.delete"].reason}
        variant="danger"
        onConfirm={remove}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}
