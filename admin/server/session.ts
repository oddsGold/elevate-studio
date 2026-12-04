import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { parseCookies } from "better-auth/cookies";
import { auth } from "@admin/server/auth";
import { ROOT_COOKIE, rootFromToken } from "@admin/server/root";

export type Admin = {
  id: string;
  email: string;
  name: string;
  root: boolean;
  twoFactorEnabled: boolean;
};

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
    };
  }

  const session = await auth.api.getSession({ headers: requestHeaders });
  if (!session || session.user.role !== "ADMIN") return null;
  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
    root: false,
    twoFactorEnabled: Boolean(session.user.twoFactorEnabled),
  };
});

export async function requireAdmin() {
  const admin = await getAdmin();
  if (!admin) redirect("/sign-in");
  if (!admin.twoFactorEnabled) redirect("/two-factor/setup");
  return admin;
}
