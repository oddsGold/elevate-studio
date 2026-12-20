import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Download } from "lucide-react";
import { getAdminProject, type AdminProject } from "@/server/modules/admin-projects";
import { formatBytes, formatDuration } from "@/shared/lib/format";
import FormError from "@admin/components/auth/FormError";
import ComponentCard from "@admin/components/common/ComponentCard";
import PageBreadcrumb from "@admin/components/common/PageBreadCrumb";
import { DeleteFileButton, DeleteProjectButton } from "@admin/components/projects/ProjectActions";
import {
  downloadProblemOf,
  downloadProblemText,
  type DownloadProblem,
} from "@admin/components/projects/download-problems";
import Badge from "@admin/components/ui/badge/Badge";
import { UserCardSkeleton } from "@admin/components/ui/skeleton/PageSkeletons";
import { Cell, Fields, Note, SimpleTable } from "@admin/components/users/CardParts";
import { formatDate, formatDateTime } from "@admin/components/users/format";
import { can, requireAdmin, type Admin } from "@admin/server/session";

export const metadata: Metadata = { title: "Project" };

type File = AdminProject["assets"][number];

const KINDS: Record<File["kind"], string> = {
  VIDEO: "Video",
  AUDIO: "Audio",
  IMAGE: "Image",
};

function FileState({ file }: { file: File }) {
  if (file.status !== "READY") return <Badge color="light">Uploading</Badge>;
  if (file.processing === "pending") return <Badge color="warning">Processing</Badge>;
  if (file.processing === "failed") return <Badge color="error">Processing failed</Badge>;
  return <Badge color="success">Ready</Badge>;
}

function fileDetails(file: File) {
  return [
    file.durationMs ? formatDuration(file.durationMs) : null,
    file.width && file.height ? `${file.width}×${file.height}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

async function Project({
  id,
  admin,
  problem,
}: {
  id: string;
  admin: Admin;
  problem: { kind: DownloadProblem; fileId?: string } | null;
}) {
  const project = await getAdminProject(id);
  if (!project) notFound();
  const name = project.name || "Untitled";
  const canDownload = can(admin, "projects.download");
  const canDelete = can(admin, "projects.delete");
  const owner = can(admin, "users.view") ? (
    <Link href={`/users/${project.owner.id}`} className="text-brand-500 hover:text-brand-600">
      {project.owner.email}
    </Link>
  ) : (
    project.owner.email
  );

  return (
    <>
      <PageBreadcrumb
        breadcrumbs={[
          { title: "Dashboard", href: "/" },
          { title: "Projects", href: "/projects" },
          { title: name },
        ]}
      />
      <div className="space-y-6">
        {problem && (
          <FormError
            message={downloadProblemText(
              problem.kind,
              project.assets.find((file) => file.id === problem.fileId)?.originalName,
            )}
          />
        )}
        <ComponentCard
          title={name}
          action={
            canDelete && (
              <DeleteProjectButton
                projectId={project.id}
                name={name}
                files={project.assets.length}
                size={formatBytes(Number(project.sizeBytes))}
                ownerEmail={project.owner.email}
              />
            )
          }
        >
          <Fields
            items={[
              ["Owner", owner],
              ["Folder", project.folder?.name ?? "—"],
              ["Size", formatBytes(Number(project.sizeBytes))],
              ["Files", String(project.assets.length)],
              [
                "Timeline",
                project.durationMs
                  ? `${formatDuration(project.durationMs)}${
                      project.clipCount !== null ? ` · ${project.clipCount} clips` : ""
                    }`
                  : "—",
              ],
              ["Saves", String(project.dataRevision)],
              ["Created", formatDateTime(project.createdAt)],
              ["Changed", formatDateTime(project.updatedAt)],
              [
                "Last opened",
                project.lastOpenedAt ? formatDateTime(project.lastOpenedAt) : "Never",
              ],
              ["Project ID", project.id],
            ]}
          />
        </ComponentCard>

        <ComponentCard title="Files">
          <SimpleTable
            columns={["File", "Type", "Original", "Proxies and previews", "State", "Uploaded", ""]}
            empty="No files in this project."
          >
            {project.assets.map((file) => (
              <tr key={file.id}>
                <Cell>
                  <span className="block max-w-xs break-words">{file.originalName}</span>
                  <span className="text-theme-xs text-gray-500 dark:text-gray-400">
                    {fileDetails(file) || file.mimeType}
                  </span>
                </Cell>
                <Cell muted>{KINDS[file.kind]}</Cell>
                <Cell muted>{formatBytes(Number(file.sizeBytes))}</Cell>
                <Cell muted>{formatBytes(Number(file.derivedSizeBytes))}</Cell>
                <Cell>
                  <FileState file={file} />
                </Cell>
                <Cell muted>{formatDate(file.createdAt)}</Cell>
                <Cell>
                  <div className="flex items-center justify-end gap-2">
                    {canDownload && file.status === "READY" && (
                      <a
                        href={`/projects/${project.id}/files/${file.id}/download`}
                        title="Download the original"
                        aria-label={`Download ${file.originalName}`}
                        className="hover:border-brand-500 hover:text-brand-500 inline-flex h-10 w-10 items-center justify-center rounded-lg border border-gray-200 text-gray-500 dark:border-gray-700 dark:text-gray-400"
                      >
                        <Download className="h-4 w-4" />
                      </a>
                    )}
                    {canDelete && (
                      <DeleteFileButton
                        projectId={project.id}
                        assetId={file.id}
                        name={file.originalName}
                        disabled={file.status !== "READY"}
                      />
                    )}
                  </div>
                </Cell>
              </tr>
            ))}
          </SimpleTable>
          {canDownload && (
            <Note>Downloads are saved in the activity log. The link works for 5 minutes.</Note>
          )}
        </ComponentCard>
      </div>
    </>
  );
}

export default async function ProjectPage({ params, searchParams }: PageProps<"/projects/[id]">) {
  const admin = await requireAdmin("projects.view");
  const { id } = await params;
  const query = await searchParams;
  const kind = downloadProblemOf(query.download);
  const fileId = typeof query.file === "string" ? query.file : undefined;
  return (
    <Suspense fallback={<UserCardSkeleton />}>
      <Project id={id} admin={admin} problem={kind && { kind, fileId }} />
    </Suspense>
  );
}
