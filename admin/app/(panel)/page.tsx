import type { Metadata } from "next";
import { prisma } from "@/server/db";
import ComponentCard from "@admin/components/common/ComponentCard";
import PageBreadcrumb from "@admin/components/common/PageBreadCrumb";
import { requireAdmin } from "@admin/server/session";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  await requireAdmin();
  const users = await prisma.user.count();

  return (
    <>
      <PageBreadcrumb breadcrumbs={[{ title: "Dashboard" }]} />
      <ComponentCard title="Overview" desc="Key numbers will appear here.">
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Users: <span className="font-medium text-gray-800 dark:text-white/90">{users}</span>
        </p>
      </ComponentCard>
    </>
  );
}
