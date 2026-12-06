import type { Metadata } from "next";
import PageBreadcrumb from "@admin/components/common/PageBreadCrumb";
import RoleForm from "@admin/components/team/RoleForm";
import { requireAdmin } from "@admin/server/session";

export const metadata: Metadata = { title: "New role" };

export default async function NewRolePage() {
  await requireAdmin("owner");

  return (
    <>
      <PageBreadcrumb
        breadcrumbs={[
          { title: "Dashboard", href: "/" },
          { title: "Roles", href: "/roles" },
          { title: "New role" },
        ]}
      />
      <RoleForm />
    </>
  );
}
