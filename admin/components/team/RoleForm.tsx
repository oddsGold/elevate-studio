"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PERMISSION_GROUPS, type Permission } from "@/server/modules/admins/permissions";
import FormError from "@admin/components/auth/FormError";
import ComponentCard from "@admin/components/common/ComponentCard";
import Checkbox from "@admin/components/form/Checkbox";
import InputField from "@admin/components/form/InputField";
import Badge from "@admin/components/ui/badge/Badge";
import Button from "@admin/components/ui/button/Button";
import { createRoleAction, updateRoleAction } from "@admin/app/actions/team";

type RoleFormProps = {
  role?: { id: string; name: string; description: string; permissions: Permission[] };
  readOnly?: boolean;
};

export default function RoleForm({ role, readOnly = false }: RoleFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [name, setName] = useState(role?.name ?? "");
  const [description, setDescription] = useState(role?.description ?? "");
  const [permissions, setPermissions] = useState<Permission[]>(role?.permissions ?? []);
  const [error, setError] = useState<string | null>(null);

  const toggle = (keys: Permission[], on: boolean) =>
    setPermissions((current) =>
      on
        ? [...new Set([...current, ...keys])]
        : current.filter((permission) => !keys.includes(permission)),
    );

  const save = () => {
    setError(null);
    startTransition(async () => {
      const input = { name, description, permissions };
      const result = role ? await updateRoleAction(role.id, input) : await createRoleAction(input);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.push("/roles");
      router.refresh();
    });
  };

  return (
    <form
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <ComponentCard
        title={readOnly ? (role?.name ?? "") : role ? "Edit role" : "New role"}
        desc={
          readOnly
            ? "The owner role always has every permission, including roles and admins. It can't be changed or deleted."
            : "Managing roles and admins stays with owners and can't be given to other roles."
        }
      >
        {!readOnly && (
          <div className="grid gap-5 md:grid-cols-2">
            <InputField
              id="role-name"
              label="Name"
              value={name}
              maxLength={40}
              onChange={(event) => setName(event.target.value)}
              autoFocus={!role}
            />
            <InputField
              id="role-description"
              label="Description (optional)"
              value={description}
              maxLength={200}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
        )}
      </ComponentCard>

      <div className="grid gap-6 lg:grid-cols-2">
        {PERMISSION_GROUPS.map((group) => {
          const keys = group.permissions.map(({ key }) => key) as Permission[];
          const allOn = readOnly || keys.every((key) => permissions.includes(key));
          return (
            <div
              key={group.name}
              className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03]"
            >
              <div className="mb-4 flex items-center justify-between gap-3">
                <h4 className="text-sm font-medium text-gray-800 dark:text-white/90">
                  {group.name}
                </h4>
                {!readOnly && keys.length > 1 && (
                  <button
                    type="button"
                    className="text-theme-xs text-brand-500 hover:text-brand-600"
                    onClick={() => toggle(keys, !allOn)}
                  >
                    {allOn ? "Clear all" : "Select all"}
                  </button>
                )}
              </div>
              <div className="space-y-3">
                {group.permissions.map((permission) => (
                  <div key={permission.key} className="flex items-center justify-between gap-3">
                    <Checkbox
                      id={`permission-${permission.key}`}
                      label={permission.label}
                      checked={readOnly || permissions.includes(permission.key)}
                      disabled={readOnly}
                      onChange={(on) => toggle([permission.key], on)}
                    />
                    {"soon" in permission && (
                      <Badge size="sm" color="light">
                        Soon
                      </Badge>
                    )}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-theme-xs text-gray-500 dark:text-gray-400">
        Soon — the feature isn&apos;t in the admin panel yet. A role that has it gets the feature as
        soon as it ships.
      </p>

      <FormError message={error} />

      <div className="flex items-center justify-end gap-3">
        <Link
          href="/roles"
          className="inline-flex items-center justify-center rounded-lg bg-white px-4 py-3 text-sm text-gray-700 ring-1 ring-gray-300 transition ring-inset hover:bg-gray-50 dark:bg-gray-800 dark:text-gray-400 dark:ring-gray-700 dark:hover:bg-white/[0.03] dark:hover:text-gray-300"
        >
          {readOnly ? "Back to roles" : "Cancel"}
        </Link>
        {!readOnly && (
          <Button size="sm" type="submit" disabled={isPending}>
            {isPending ? "Saving..." : role ? "Save changes" : "Create role"}
          </Button>
        )}
      </div>
    </form>
  );
}
