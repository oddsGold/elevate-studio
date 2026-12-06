import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { parseCookies } from "better-auth/cookies";
import { adminAccess } from "@/server/modules/admins";
import { PERMISSIONS, type Permission } from "@/server/modules/admins/permissions";
import { auth } from "@admin/server/auth";
import { ROOT_COOKIE, rootFromToken } from "@admin/server/root";

export type Admin = {
  id: string;
  email: string;
  name: string;
  root: boolean;
  twoFactorEnabled: boolean;
  roleName: string;
  owner: boolean;
  permissions: readonly Permission[];
};

export type AdminAccess = Permission | "owner";

export const ROOT_ADMIN_NAME = "Superadmin";

export const getAdmin = cache(async (): Promise<Admin | null> => {
  const requestHeaders = await headers();
  const root = rootFromToken(parseCookies(requestHeaders.get("cookie") ?? "").get(ROOT_COOKIE));
  if (root) {
    return {
      id: root.id,
      email: root.email,
      name: ROOT_ADMIN_NAME,
      root: true,
      twoFactorEnabled: true,
      roleName: ROOT_ADMIN_NAME,
      owner: true,
      permissions: PERMISSIONS,
    };
  }

  const session = await auth.api.getSession({ headers: requestHeaders });
  if (!session || session.user.role !== "ADMIN") return null;
  const access = await adminAccess(session.user.id);
  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
    root: false,
    twoFactorEnabled: Boolean(session.user.twoFactorEnabled),
    roleName: access?.roleName ?? "No role",
    owner: access?.owner ?? false,
    permissions: access?.owner ? PERMISSIONS : (access?.permissions ?? []),
  };
});

export function can(admin: Admin, access: AdminAccess) {
  return access === "owner" ? admin.owner : admin.permissions.includes(access);
}

export async function requireAdmin(access?: AdminAccess) {
  const admin = await getAdmin();
  if (!admin) redirect("/sign-in");
  if (!admin.twoFactorEnabled) redirect("/two-factor/setup");
  if (access && !can(admin, access)) notFound();
  return admin;
}
