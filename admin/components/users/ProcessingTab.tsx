import { FAILED_JOBS_DAYS, type UserCard } from "@/server/modules/admin-users/card";
import ComponentCard from "@admin/components/common/ComponentCard";
import { Cell, SimpleTable } from "@admin/components/users/CardParts";
import { formatDateTime } from "@admin/components/users/format";

type Job = UserCard["processing"]["open"][number];

const TYPES: Record<string, string> = {
  THUMBNAIL: "Thumbnails",
  WAVEFORM: "Waveform",
  PROXY: "Proxy",
  PROXY_RANGE: "Proxy of a part",
};

const STATUSES: Record<string, string> = {
  QUEUED: "Queued",
  RUNNING: "Running",
  DEFERRED: "Waiting",
};

function JobFile({ job }: { job: Job }) {
  return (
    <>
      <span className="block">{job.assetName}</span>
      <span className="text-theme-xs text-gray-500 dark:text-gray-400">{job.projectName}</span>
    </>
  );
}

export default function ProcessingTab({ user }: { user: UserCard }) {
  const { open, failed } = user.processing;
  return (
    <div className="space-y-6">
      <ComponentCard title="Running now">
        <SimpleTable
          columns={["File", "Job", "State", "Tries", "Queued", "Started"]}
          empty="Nothing is running."
        >
          {open.map((job) => (
            <tr key={job.id}>
              <Cell>
                <JobFile job={job} />
              </Cell>
              <Cell muted>{TYPES[job.type] ?? job.type}</Cell>
              <Cell muted>{STATUSES[job.status] ?? job.status}</Cell>
              <Cell muted>{job.attempts}</Cell>
              <Cell muted>{formatDateTime(job.createdAt)}</Cell>
              <Cell muted>{formatDateTime(job.startedAt)}</Cell>
            </tr>
          ))}
        </SimpleTable>
      </ComponentCard>
      <ComponentCard title={`Failed in the last ${FAILED_JOBS_DAYS} days`}>
        <SimpleTable columns={["File", "Job", "Error", "Tries", "Failed"]} empty="Nothing failed.">
          {failed.map((job) => (
            <tr key={job.id}>
              <Cell>
                <JobFile job={job} />
              </Cell>
              <Cell muted>{TYPES[job.type] ?? job.type}</Cell>
              <Cell muted>
                <span className="block max-w-md break-words">{job.error ?? "—"}</span>
              </Cell>
              <Cell muted>{job.attempts}</Cell>
              <Cell muted>{formatDateTime(job.finishedAt)}</Cell>
            </tr>
          ))}
        </SimpleTable>
      </ComponentCard>
    </div>
  );
}
