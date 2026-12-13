import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getUserBilling, getUserCard } from "@/server/modules/admin-users/card";
import PageBreadcrumb from "@admin/components/common/PageBreadCrumb";
import OverviewTab from "@admin/components/users/OverviewTab";
import PaymentsTab from "@admin/components/users/PaymentsTab";
import ProcessingTab from "@admin/components/users/ProcessingTab";
import SessionsTab from "@admin/components/users/SessionsTab";
import StorageTab from "@admin/components/users/StorageTab";
import UsageTab from "@admin/components/users/UsageTab";
import UserHeader from "@admin/components/users/UserHeader";
import UserTabs, { userTabOf } from "@admin/components/users/UserTabs";
import { requireAdmin } from "@admin/server/session";

export const metadata: Metadata = { title: "User" };

export default async function UserPage({ params, searchParams }: PageProps<"/users/[id]">) {
  await requireAdmin("users.view");
  const { id } = await params;
  const tab = userTabOf((await searchParams).tab);
  const user = await getUserCard(id);
  if (!user) notFound();
  const billing =
    tab === "overview" || tab === "payments"
      ? await getUserBilling(user)
      : ({ connected: false } as const);

  return (
    <>
      <PageBreadcrumb
        breadcrumbs={[
          { title: "Dashboard", href: "/" },
          { title: "Users", href: "/users" },
          { title: user.email },
        ]}
      />
      <div className="space-y-6">
        <UserHeader user={user} />
        <UserTabs userId={user.id} active={tab} />
        {tab === "overview" && <OverviewTab user={user} billing={billing} />}
        {tab === "sessions" && <SessionsTab user={user} />}
        {tab === "usage" && <UsageTab user={user} />}
        {tab === "payments" && <PaymentsTab userId={user.id} billing={billing} />}
        {tab === "storage" && <StorageTab user={user} />}
        {tab === "processing" && <ProcessingTab user={user} />}
      </div>
    </>
  );
}
