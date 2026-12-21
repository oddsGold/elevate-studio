import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getUserBilling, getUserCard } from "@/server/modules/admin-users/card";
import PageBreadcrumb from "@admin/components/common/PageBreadCrumb";
import ActivityTab from "@admin/components/users/ActivityTab";
import NotesTab from "@admin/components/users/NotesTab";
import OverviewTab from "@admin/components/users/OverviewTab";
import PaymentsTab from "@admin/components/users/PaymentsTab";
import ProcessingTab from "@admin/components/users/ProcessingTab";
import SessionsTab from "@admin/components/users/SessionsTab";
import StorageTab from "@admin/components/users/StorageTab";
import UsageTab from "@admin/components/users/UsageTab";
import UserHeader from "@admin/components/users/UserHeader";
import UserTabs, { userTabOf, type UserTab } from "@admin/components/users/UserTabs";
import { UserCardSkeleton } from "@admin/components/ui/skeleton/PageSkeletons";
import { can, requireAdmin, type Admin } from "@admin/server/session";

export const metadata: Metadata = { title: "User" };

const OWNER_ONLY_ON_ADMINS = [
  "account.verifyEmail",
  "account.changeEmail",
  "account.passwordReset",
  "account.signOut",
] as const;

async function UserCard({
  id,
  tab,
  page,
  admin,
}: {
  id: string;
  tab: UserTab;
  page: number;
  admin: Admin;
}) {
  const user = await getUserCard(id);
  if (!user) notFound();
  const manages = !user.admin || admin.owner;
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
        <UserTabs
          userId={user.id}
          active={tab}
          hidden={can(admin, "audit.view") ? [] : ["activity"]}
        />
        {tab === "overview" && (
          <OverviewTab
            user={user}
            billing={billing}
            canManageAccess={can(admin, "access.manage")}
            account={{
              ownerOnly: !manages && OWNER_ONLY_ON_ADMINS.some((access) => can(admin, access)),
              verifyEmail: can(admin, "account.verifyEmail") && manages,
              changeEmail: can(admin, "account.changeEmail") && manages,
              passwordReset: can(admin, "account.passwordReset") && manages,
              signOut: can(admin, "account.signOut") && manages,
              block: can(admin, "account.block"),
              delete: can(admin, "account.delete"),
            }}
            subscriptionActions={{
              cancelAtPeriodEnd: can(admin, "billing.cancelAtPeriodEnd"),
              cancelNow: can(admin, "billing.cancelNow"),
              retry: can(admin, "billing.retry"),
            }}
          />
        )}
        {tab === "sessions" && <SessionsTab user={user} />}
        {tab === "usage" && (
          <UsageTab
            user={user}
            canAdjust={can(admin, "usage.adjust")}
            canReset={can(admin, "usage.freeReset")}
          />
        )}
        {tab === "payments" && (
          <PaymentsTab
            userId={user.id}
            billing={billing}
            canRefund={can(admin, "billing.refund")}
          />
        )}
        {tab === "storage" && <StorageTab user={user} linkProjects={can(admin, "projects.view")} />}
        {tab === "processing" && <ProcessingTab user={user} />}
        {tab === "notes" && <NotesTab userId={user.id} canWrite={can(admin, "users.notes")} />}
        {tab === "activity" && <ActivityTab userId={user.id} requestedPage={page} />}
      </div>
    </>
  );
}

export default async function UserPage({ params, searchParams }: PageProps<"/users/[id]">) {
  const admin = await requireAdmin("users.view");
  const { id } = await params;
  const query = await searchParams;
  const requested = userTabOf(query.tab);
  const tab = requested === "activity" && !can(admin, "audit.view") ? "overview" : requested;
  const page = Number(typeof query.page === "string" ? query.page : 1) || 1;

  return (
    <Suspense key={`${tab}:${page}`} fallback={<UserCardSkeleton />}>
      <UserCard id={id} tab={tab} page={page} admin={admin} />
    </Suspense>
  );
}
