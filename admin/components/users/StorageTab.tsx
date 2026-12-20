import Link from "next/link";
import type { UserCard } from "@/server/modules/admin-users/card";
import { formatBytes } from "@/shared/lib/format";
import ComponentCard from "@admin/components/common/ComponentCard";
import { Cell, Fields, SimpleTable } from "@admin/components/users/CardParts";
import { formatDate, formatShare } from "@admin/components/users/format";

export default function StorageTab({
  user,
  linkProjects,
}: {
  user: UserCard;
  linkProjects: boolean;
}) {
  const used = Number(user.storageUsedBytes);
  const quota = user.storageQuotaBytes === null ? null : Number(user.storageQuotaBytes);
  const over = quota !== null && used > quota;
  return (
    <div className="space-y-6">
      <ComponentCard title="Storage">
        <Fields
          items={[
            [
              "Used",
              <span key="used" className={over ? "text-error-600 dark:text-error-500" : undefined}>
                {formatBytes(used)}
                {quota !== null && ` of ${formatBytes(quota)} (${formatShare(used / quota)})`}
              </span>,
            ],
            [
              "Quota",
              quota === null ? (user.unlimited ? "No limit" : "No plan") : formatBytes(quota),
            ],
            ["Files deleted on", formatDate(user.subscription?.filesDeleteAt)],
          ]}
        />
      </ComponentCard>
      <ComponentCard
        title="Projects"
        desc={
          user.projects.total > user.projects.items.length
            ? `The ${user.projects.items.length} most recently changed of ${user.projects.total}.`
            : undefined
        }
      >
        <SimpleTable
          columns={["Project", "Files", "Size", "Created", "Changed", "Last opened"]}
          empty="No projects."
        >
          {user.projects.items.map((project) => (
            <tr key={project.id}>
              <Cell>
                {linkProjects ? (
                  <Link
                    href={`/projects/${project.id}`}
                    className="text-brand-500 hover:text-brand-600"
                  >
                    {project.name || "Untitled"}
                  </Link>
                ) : (
                  project.name || "Untitled"
                )}
              </Cell>
              <Cell muted>{project.files}</Cell>
              <Cell muted>{formatBytes(Number(project.sizeBytes))}</Cell>
              <Cell muted>{formatDate(project.createdAt)}</Cell>
              <Cell muted>{formatDate(project.updatedAt)}</Cell>
              <Cell muted>{project.lastOpenedAt ? formatDate(project.lastOpenedAt) : "Never"}</Cell>
            </tr>
          ))}
        </SimpleTable>
      </ComponentCard>
    </div>
  );
}
