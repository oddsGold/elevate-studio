import type { Metadata } from "next";
import { listAdmins, listRoles } from "@/server/modules/admins";
import PageBreadcrumb from "@admin/components/common/PageBreadCrumb";
import AdminsManager from "@admin/components/team/AdminsManager";
import { requireAdmin } from "@admin/server/session";

export const metadata: Metadata = { title: "Admins" };

const dateFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
});

export default async function AdminsPage() {
  const admin = await requireAdmin("owner");
  const [admins, roles] = await Promise.all([listAdmins(), listRoles()]);

  return (
    <>
      <PageBreadcrumb breadcrumbs={[{ title: "Dashboard", href: "/" }, { title: "Admins" }]} />
      <AdminsManager
        currentAdminId={admin.id}
        roles={roles.map(({ id, name }) => ({ id, name }))}
        admins={admins.map((row) => ({
          id: row.id,
          name: row.name,
          email: row.email,
          roleId: row.adminRole?.id ?? null,
          roleName: row.adminRole?.name ?? null,
          twoFactorEnabled: row.twoFactorEnabled,
          emailVerified: row.emailVerified,
          hasPassword: row.hasPassword,
          registeredOn: dateFormat.format(row.createdAt),
        }))}
      />
    </>
  );
}
