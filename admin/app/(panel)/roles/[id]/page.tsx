import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getRole } from "@/server/modules/admins";
import { ApiError } from "@/server/http/errors";
import PageBreadcrumb from "@admin/components/common/PageBreadCrumb";
import RoleForm from "@admin/components/team/RoleForm";
import { requireAdmin } from "@admin/server/session";

export const metadata: Metadata = { title: "Role" };

async function roleOrNotFound(id: string) {
  try {
    return await getRole(id);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
}

export default async function RolePage({ params }: PageProps<"/roles/[id]">) {
  await requireAdmin("owner");
  const { id } = await params;
  const role = await roleOrNotFound(id);

  return (
    <>
      <PageBreadcrumb
        breadcrumbs={[
          { title: "Dashboard", href: "/" },
          { title: "Roles", href: "/roles" },
          { title: role.name },
        ]}
      />
      <RoleForm
        readOnly={role.builtIn}
        role={{
          id: role.id,
          name: role.name,
          description: role.description,
          permissions: role.permissions,
        }}
      />
    </>
  );
}
