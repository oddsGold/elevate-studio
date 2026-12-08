"use server";

import {
  addAdmin,
  createRole,
  deleteRole,
  getRole,
  removeAdmin,
  roleChanges,
  setAdminRole,
  updateRole,
  type RoleInput,
} from "@/server/modules/admins";
import { knownPermissions } from "@/server/modules/admins/permissions";
import { runAdminAction } from "@admin/server/actions";

export async function createRoleAction(input: RoleInput) {
  return runAdminAction({ access: "owner", action: "role.create" }, async ({ db }) => {
    const role = await createRole(input, db);
    return {
      data: { id: role.id },
      target: { type: "role", id: role.id, label: role.name },
      details: {
        description: role.description,
        permissions: knownPermissions(role.permissions),
      },
    };
  });
}

export async function updateRoleAction(roleId: string, input: RoleInput) {
  return runAdminAction({ access: "owner", action: "role.update" }, async ({ db }) => {
    const before = await getRole(roleId, db);
    const role = await updateRole(roleId, input, db);
    return {
      data: null,
      target: { type: "role", id: role.id, label: role.name },
      details: roleChanges(before, role),
    };
  });
}

export async function deleteRoleAction(roleId: string, reason?: string) {
  return runAdminAction({ access: "owner", action: "role.delete", reason }, async ({ db }) => {
    const before = await getRole(roleId, db);
    const role = await deleteRole(roleId, db);
    return {
      data: { name: role.name },
      target: { type: "role", id: role.id, label: role.name },
      details: { description: before.description, permissions: before.permissions },
    };
  });
}

export async function addAdminAction(email: string, roleId: string, reason?: string) {
  return runAdminAction({ access: "owner", action: "admin.add", reason }, async ({ db }) => {
    const result = await addAdmin(email, roleId, db);
    return {
      data: {
        email: result.email,
        emailVerified: result.emailVerified,
        hasPassword: result.hasPassword,
      },
      target: { type: "user", id: result.id, label: result.email },
      details: { role: result.role },
    };
  });
}

export async function setAdminRoleAction(userId: string, roleId: string, reason?: string) {
  return runAdminAction({ access: "owner", action: "admin.setRole", reason }, async ({ db }) => {
    const result = await setAdminRole(userId, roleId, db);
    return {
      data: { email: result.email, role: result.role },
      target: { type: "user", id: result.id, label: result.email },
      details: { role: { from: result.previousRole, to: result.role } },
    };
  });
}

export async function removeAdminAction(userId: string, reason?: string) {
  return runAdminAction({ access: "owner", action: "admin.remove", reason }, async ({ db }) => {
    const result = await removeAdmin(userId, db);
    return {
      data: { email: result.email },
      target: { type: "user", id: result.id, label: result.email },
      details: { role: result.previousRole },
    };
  });
}
