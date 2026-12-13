import { Activity, Cpu, HardDrive, Users } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { DASHBOARD_RANGES, getDashboard, type DashboardRange } from "@/server/modules/stats";
import { formatBytes } from "@/shared/lib/format";
import ComponentCard from "@admin/components/common/ComponentCard";
import PageBreadcrumb from "@admin/components/common/PageBreadCrumb";
import DashboardCharts from "@admin/components/dashboard/DashboardCharts";
import { formatCost, formatCount } from "@admin/components/dashboard/format";
import MetricCard from "@admin/components/dashboard/MetricCard";
import { DashboardSkeleton } from "@admin/components/ui/skeleton/PageSkeletons";
import { can, requireAdmin } from "@admin/server/session";

export const metadata: Metadata = { title: "Dashboard" };

function rangeOf(value: string | string[] | undefined): DashboardRange {
  const days = Number(value);
  return DASHBOARD_RANGES.find((range) => range === days) ?? 30;
}

function RangeTabs({ selected }: { selected: DashboardRange }) {
  return (
    <div className="flex items-center gap-0.5 rounded-lg bg-gray-100 p-0.5 dark:bg-gray-900">
      {DASHBOARD_RANGES.map((range) => (
        <Link
          key={range}
          href={range === 30 ? "/" : `/?range=${range}`}
          className={`text-theme-sm rounded-md px-3 py-2 font-medium hover:text-gray-900 dark:hover:text-white ${
            range === selected
              ? "shadow-theme-xs bg-white text-gray-900 dark:bg-gray-800 dark:text-white"
              : "text-gray-500 dark:text-gray-400"
          }`}
        >
          {range} days
        </Link>
      ))}
    </div>
  );
}

export default async function DashboardPage({ searchParams }: PageProps<"/">) {
  const admin = await requireAdmin();

  if (!can(admin, "dashboard.view")) {
    return (
      <>
        <PageBreadcrumb breadcrumbs={[{ title: "Dashboard" }]} />
        <ComponentCard title={`Welcome, ${admin.name || admin.email}`}>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Your role ({admin.roleName}) doesn&apos;t include the dashboard. Ask an owner if you
            need it.
          </p>
        </ComponentCard>
      </>
    );
  }

  const range = rangeOf((await searchParams).range);

  return (
    <Suspense key={range} fallback={<DashboardSkeleton />}>
      <Dashboard range={range} />
    </Suspense>
  );
}

async function Dashboard({ range }: { range: DashboardRange }) {
  const { users, storage, processing, days } = await getDashboard(range);

  return (
    <>
      <PageBreadcrumb breadcrumbs={[{ title: "Dashboard" }]} />
      <div className="space-y-4 md:space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:gap-6 xl:grid-cols-4">
          <MetricCard
            icon={Users}
            label="Users"
            value={formatCount(users.total)}
            details={[
              `${formatCount(users.admins)} of them admins`,
              `New: ${formatCount(users.newToday)} today · ${formatCount(users.new7)} in 7 days · ${formatCount(users.new30)} in 30 days`,
            ]}
            hint="Every account in the platform, admins included. New means signed up today, in the last 7 or in the last 30 days (UTC)."
          />
          <MetricCard
            icon={Activity}
            label="Active in 7 days"
            value={formatCount(users.active7)}
            details={[`${formatCount(users.active30)} in 30 days`]}
            hint="People who used the platform or the editor in the last 7 days: they opened it, stayed signed in or opened a project. Below — the same for 30 days."
          />
          <MetricCard
            icon={HardDrive}
            label="Storage"
            value={formatBytes(Number(storage.bytes))}
            details={[`R2 about ${formatCost(storage.r2MicroUsdPerMonth)} a month`]}
            hint="Files of all users as the platform counts them: originals, proxies, thumbnails and covers. The R2 cost is an estimate — GB × $0.015 a month, without the free 10 GB and request fees."
          />
          <MetricCard
            icon={Cpu}
            label="Processing today"
            value={formatCost(processing.todayMicroUsd)}
            details={[`${formatCost(processing.last30MicroUsd)} in 30 days`]}
            hint="An estimate of server video processing: job time × machine price — Runpod for proxies (about $0.34 an hour), Cloudflare for thumbnails and waveforms (about $0.13 an hour). Jobs count on the UTC day they started; machine start-up and idle time aren't included."
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-theme-sm text-gray-500 dark:text-gray-400">Days are counted in UTC.</p>
          <RangeTabs selected={range} />
        </div>

        <DashboardCharts days={days} />
      </div>
    </>
  );
}
