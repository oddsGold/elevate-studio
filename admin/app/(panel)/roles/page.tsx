import type { Metadata } from "next";
import { listRoles } from "@/server/modules/admins";
import { PERMISSIONS } from "@/server/modules/admins/permissions";
import PageBreadcrumb from "@admin/components/common/PageBreadCrumb";
import RolesList from "@admin/components/team/RolesList";
import { requireAdmin } from "@admin/server/session";

export const metadata: Metadata = { title: "Roles" };

export default async function RolesPage() {
  await requireAdmin("owner");
  const roles = await listRoles();

  return (
    <>
      <PageBreadcrumb breadcrumbs={[{ title: "Dashboard", href: "/" }, { title: "Roles" }]} />
      <RolesList
        total={PERMISSIONS.length}
        roles={roles.map((role) => ({
          id: role.id,
          name: role.name,
          description: role.description,
          builtIn: role.builtIn,
          permissions: role.permissions.length,
          admins: role.admins,
        }))}
      />
    </>
  );
}
