import type { Metadata } from "next";
import ComponentCard from "@admin/components/common/ComponentCard";
import PageBreadcrumb from "@admin/components/common/PageBreadCrumb";

export const metadata: Metadata = { title: "Users" };

export default function UsersPage() {
  return (
    <>
      <PageBreadcrumb breadcrumbs={[{ title: "Dashboard", href: "/" }, { title: "Users" }]} />
      <ComponentCard title="Users" desc="The list of users will appear here.">
        <p className="text-sm text-gray-500 dark:text-gray-400">Coming soon.</p>
      </ComponentCard>
    </>
  );
}
