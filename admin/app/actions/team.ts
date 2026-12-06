"use server";

import {
  addAdmin,
  createRole,
  deleteRole,
  removeAdmin,
  setAdminRole,
  updateRole,
  type RoleInput,
} from "@/server/modules/admins";
import { runAdminAction } from "@admin/server/actions";

export async function createRoleAction(input: RoleInput) {
  return runAdminAction("owner", async () => {
    const role = await createRole(input);
    return { id: role.id };
  });
}

export async function updateRoleAction(roleId: string, input: RoleInput) {
  return runAdminAction("owner", async () => {
    await updateRole(roleId, input);
    return null;
  });
}

export async function deleteRoleAction(roleId: string) {
  return runAdminAction("owner", () => deleteRole(roleId));
}

export async function addAdminAction(email: string, roleId: string) {
  return runAdminAction("owner", async () => {
    const result = await addAdmin(email, roleId);
    return {
      email: result.email,
      emailVerified: result.emailVerified,
      hasPassword: result.hasPassword,
    };
  });
}

export async function setAdminRoleAction(userId: string, roleId: string) {
  return runAdminAction("owner", () => setAdminRole(userId, roleId));
}

export async function removeAdminAction(userId: string) {
  return runAdminAction("owner", () => removeAdmin(userId));
}
