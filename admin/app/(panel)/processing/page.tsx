import { AlertTriangle, CheckCircle2, Cpu, Loader } from "lucide-react";
import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import {
  PROCESSING_FAILED_LIMIT,
  PROCESSING_RANGES,
  PROCESSING_USERS_LIMIT,
  getProcessingReport,
  type ProcessingRange,
} from "@/server/modules/stats/processing";
import ComponentCard from "@admin/components/common/ComponentCard";
import PageBreadcrumb from "@admin/components/common/PageBreadCrumb";
import { ProcessingCostChart } from "@admin/components/dashboard/DashboardCharts";
import { formatCost, formatCount } from "@admin/components/dashboard/format";
import MetricCard from "@admin/components/dashboard/MetricCard";
import { ERROR_REASONS, JOB_TYPES, formatSeconds } from "@admin/components/processing/labels";
import { DashboardSkeleton } from "@admin/components/ui/skeleton/PageSkeletons";
import { Cell, Note, SimpleTable } from "@admin/components/users/CardParts";
import { formatDateTime, formatShare } from "@admin/components/users/format";
import { can, requireAdmin } from "@admin/server/session";

export const metadata: Metadata = { title: "Processing" };

function rangeOf(value: string | string[] | undefined): ProcessingRange {
  const days = Number(value);
  return PROCESSING_RANGES.find((range) => range === days) ?? 30;
}

function RangeTabs({ selected }: { selected: ProcessingRange }) {
  return (
    <div className="flex items-center gap-0.5 rounded-lg bg-gray-100 p-0.5 dark:bg-gray-900">
      {PROCESSING_RANGES.map((range) => (
        <Link
          key={range}
          href={range === 30 ? "/processing" : `/processing?range=${range}`}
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

function Person({ id, email, linked }: { id: string; email: string; linked: boolean }) {
  if (!linked) return <>{email}</>;
  return (
    <Link href={`/users/${id}`} className="hover:text-brand-500">
      {email}
    </Link>
  );
}

function ErrorText({ children }: { children: ReactNode }) {
  return <span className="block max-w-md break-words">{children ?? "—"}</span>;
}

export default async function ProcessingPage({ searchParams }: PageProps<"/processing">) {
  const admin = await requireAdmin("processing.view");
  const range = rangeOf((await searchParams).range);

  return (
    <Suspense key={range} fallback={<DashboardSkeleton />}>
      <Processing range={range} linkUsers={can(admin, "users.view")} />
    </Suspense>
  );
}

async function Processing({ range, linkUsers }: { range: ProcessingRange; linkUsers: boolean }) {
  const report = await getProcessingReport(range);
  const { jobs, cost } = report;
  const ended = jobs.succeeded + jobs.failed;

  return (
    <>
      <PageBreadcrumb breadcrumbs={[{ title: "Dashboard", href: "/" }, { title: "Processing" }]} />
      <div className="space-y-4 md:space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-theme-sm text-gray-500 dark:text-gray-400">
            Thumbnails and waveforms run on Cloudflare, proxies on Runpod. Days are counted in UTC.
          </p>
          <RangeTabs selected={range} />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:gap-6 xl:grid-cols-4">
          <MetricCard
            icon={CheckCircle2}
            label="Done"
            value={formatCount(jobs.succeeded)}
            details={[`${ended ? formatShare(jobs.succeeded / ended) : "—"} of finished jobs`]}
            hint={`Jobs that finished well in the last ${range} days. The share leaves out cancelled jobs (the file was deleted).`}
          />
          <MetricCard
            icon={AlertTriangle}
            label="Failed"
            value={formatCount(jobs.failed)}
            details={[`${formatCount(jobs.cancelled)} cancelled`]}
            hint="Jobs that failed after all their tries. Cancelled — the file was deleted while it was processed."
          />
          <MetricCard
            icon={Loader}
            label="Running now"
            value={formatCount(jobs.open)}
            details={["Queued, running or waiting for the editor"]}
            hint="Jobs that aren't finished yet, whatever day they started. Waiting — a long file whose proxies wait until the editor asks for them."
          />
          <MetricCard
            icon={Cpu}
            label="Cost"
            value={formatCost(cost.cloudflareMicroUsd + cost.runpodMicroUsd)}
            details={[
              `Cloudflare ${formatCost(cost.cloudflareMicroUsd)} · Runpod ${formatCost(cost.runpodMicroUsd)}`,
            ]}
            hint="An estimate, as on the dashboard: job time × machine price — Runpod about $0.34 an hour, Cloudflare about $0.13 an hour. Machine start-up and idle time aren't included."
          />
        </div>

        <ComponentCard
          title="Time by job"
          desc="Jobs that finished well in this period. Waiting — from the upload to the start; tries after a failure and long files that waited for the editor are left out. 95% — 95 of 100 jobs were faster than this."
        >
          <SimpleTable
            columns={["Job", "Done", "Waiting", "Processing", "95% within", "Per minute of video"]}
            empty="Nothing finished in this period."
          >
            {report.times.map((row) => (
              <tr key={row.type}>
                <Cell>{JOB_TYPES[row.type] ?? row.type}</Cell>
                <Cell muted>{formatCount(row.jobs)}</Cell>
                <Cell muted>{formatSeconds(row.waitSeconds)}</Cell>
                <Cell muted>{formatSeconds(row.runSeconds)}</Cell>
                <Cell muted>{formatSeconds(row.runP95Seconds)}</Cell>
                <Cell muted>{formatSeconds(row.secondsPerMediaMinute)}</Cell>
              </tr>
            ))}
          </SimpleTable>
          <Note>
            Per minute of video — how long Runpod works on one minute of the file. If it grows, the
            proxies got slower.
          </Note>
        </ComponentCard>

        <ComponentCard
          title="Errors"
          desc="Failed jobs by job and reason. The reason is read from the error text; the example is the latest one."
        >
          <SimpleTable
            columns={["Job", "Reason", "Failed", "Last time", "Example"]}
            empty="Nothing failed in this period."
          >
            {report.errors.map((group) => (
              <tr key={`${group.type}:${group.reason}`}>
                <Cell>{JOB_TYPES[group.type] ?? group.type}</Cell>
                <Cell>{ERROR_REASONS[group.reason]}</Cell>
                <Cell muted>{formatCount(group.jobs)}</Cell>
                <Cell muted>{formatDateTime(group.lastAt)}</Cell>
                <Cell muted>
                  <ErrorText>{group.example}</ErrorText>
                </Cell>
              </tr>
            ))}
          </SimpleTable>
        </ComponentCard>

        <ComponentCard
          title="Latest failed jobs"
          desc={`The last ${PROCESSING_FAILED_LIMIT} in this period.`}
        >
          <SimpleTable
            columns={["User", "File", "Job", "Error", "Tries", "Failed"]}
            empty="Nothing failed in this period."
          >
            {report.failed.map((job) => (
              <tr key={job.id}>
                <Cell>
                  <Person id={job.userId} email={job.email} linked={linkUsers} />
                </Cell>
                <Cell>
                  <span className="block">{job.assetName}</span>
                  <span className="text-theme-xs text-gray-500 dark:text-gray-400">
                    {job.projectName}
                  </span>
                </Cell>
                <Cell muted>{JOB_TYPES[job.type] ?? job.type}</Cell>
                <Cell muted>
                  <ErrorText>{job.error}</ErrorText>
                </Cell>
                <Cell muted>{job.attempts}</Cell>
                <Cell muted>{formatDateTime(job.finishedAt)}</Cell>
              </tr>
            ))}
          </SimpleTable>
        </ComponentCard>

        <ProcessingCostChart days={report.days} />

        <ComponentCard
          title="Cost by user"
          desc={`The ${PROCESSING_USERS_LIMIT} most expensive people in this period, by the day a job started.`}
        >
          <SimpleTable
            columns={["User", "Jobs", "Cloudflare", "Runpod", "Total"]}
            empty="Nothing was processed in this period."
          >
            {report.users.map((user) => (
              <tr key={user.userId}>
                <Cell>
                  <Person id={user.userId} email={user.email} linked={linkUsers} />
                </Cell>
                <Cell muted>{formatCount(user.jobs)}</Cell>
                <Cell muted>{formatCost(user.cloudflareMicroUsd)}</Cell>
                <Cell muted>{formatCost(user.runpodMicroUsd)}</Cell>
                <Cell>{formatCost(user.cloudflareMicroUsd + user.runpodMicroUsd)}</Cell>
              </tr>
            ))}
          </SimpleTable>
          <Note>
            {report.usersWithCost > report.users.length &&
              `${formatCount(report.usersWithCost)} people had processing in this period. `}
            Deleted accounts: {formatCost(report.deletedUsers.cloudflareMicroUsd)} Cloudflare ·{" "}
            {formatCost(report.deletedUsers.runpodMicroUsd)} Runpod (kept only by day).
          </Note>
        </ComponentCard>
      </div>
    </>
  );
}
