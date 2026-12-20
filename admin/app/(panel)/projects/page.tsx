import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Eye } from "lucide-react";
import {
  DEFAULT_PROJECT_PAGE_SIZE,
  DEFAULT_PROJECT_SORT,
  listAdminProjects,
  parseProjectQuery,
  PROJECT_PAGE_SIZES,
  projectQueryParams,
  type AdminProjectRow,
  type ProjectListQuery,
} from "@/server/modules/admin-projects";
import { formatBytes } from "@/shared/lib/format";
import PageBreadcrumb from "@admin/components/common/PageBreadCrumb";
import CrudPagination from "@admin/components/crud/CrudPagination";
import CrudTable from "@admin/components/crud/CrudTable";
import CrudToolbar from "@admin/components/crud/CrudToolbar";
import type { CrudColumn } from "@admin/components/crud/types";
import { TableSkeleton } from "@admin/components/ui/skeleton/PageSkeletons";
import { formatDate } from "@admin/components/users/format";
import { can, requireAdmin } from "@admin/server/session";

export const metadata: Metadata = { title: "Projects" };

const COLUMNS: CrudColumn[] = [
  { label: "Project" },
  { label: "Owner" },
  { label: "Files" },
  { label: "Size", sort: "size" },
  { label: "Created", sort: "created" },
  { label: "Changed", sort: "changed" },
  { label: "Last opened", sort: "opened" },
  { label: "", className: "w-16" },
];

const muted = "text-theme-sm px-5 py-4 whitespace-nowrap text-gray-500 dark:text-gray-400";

function ProjectCells({ project, linkUsers }: { project: AdminProjectRow; linkUsers: boolean }) {
  const name = project.name || "Untitled";
  return (
    <tr className="group relative cursor-pointer hover:bg-gray-50 dark:hover:bg-white/[0.02]">
      <td className="px-5 py-4">
        <Link
          href={`/projects/${project.id}`}
          className="text-theme-sm group-hover:text-brand-500 dark:group-hover:text-brand-400 block font-medium text-gray-800 before:absolute before:inset-0 dark:text-white/90"
        >
          {name}
        </Link>
      </td>
      <td className="text-theme-sm px-5 py-4 text-gray-800 dark:text-white/90">
        {linkUsers ? (
          <Link href={`/users/${project.owner.id}`} className="hover:text-brand-500 relative z-10">
            {project.owner.email}
          </Link>
        ) : (
          project.owner.email
        )}
        {project.owner.name && (
          <span className="text-theme-xs block text-gray-500 dark:text-gray-400">
            {project.owner.name}
          </span>
        )}
      </td>
      <td className={muted}>{project.files}</td>
      <td className={muted}>{formatBytes(Number(project.sizeBytes))}</td>
      <td className={muted}>{formatDate(project.createdAt)}</td>
      <td className={muted}>{formatDate(project.updatedAt)}</td>
      <td className={muted}>{project.lastOpenedAt ? formatDate(project.lastOpenedAt) : "Never"}</td>
      <td className="px-5 py-4 text-end">
        <Link
          href={`/projects/${project.id}`}
          title="View details"
          aria-label={`View details of ${name}`}
          className="group-hover:border-brand-500 group-hover:text-brand-500 relative z-10 inline-flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 text-gray-500 dark:border-gray-700 dark:text-gray-400"
        >
          <Eye className="h-4 w-4" />
        </Link>
      </td>
    </tr>
  );
}

async function ProjectsTable({
  query,
  linkUsers,
}: {
  query: ProjectListQuery;
  linkUsers: boolean;
}) {
  const { projects, total, page, pages, pageSize } = await listAdminProjects(query);
  const params = projectQueryParams({ ...query, page });

  return (
    <>
      <CrudTable
        columns={COLUMNS}
        sort={query.sort ?? DEFAULT_PROJECT_SORT}
        defaultSort={DEFAULT_PROJECT_SORT}
        path="/projects"
        params={params}
        empty="No projects match this search."
      >
        {projects.map((project) => (
          <ProjectCells key={project.id} project={project} linkUsers={linkUsers} />
        ))}
      </CrudTable>
      <CrudPagination
        path="/projects"
        params={params}
        page={page}
        pages={pages}
        pageSize={pageSize}
        total={total}
        shown={projects.length}
      />
    </>
  );
}

export default async function ProjectsPage({ searchParams }: PageProps<"/projects">) {
  const admin = await requireAdmin("projects.view");
  const params = await searchParams;
  const query = parseProjectQuery(params);

  return (
    <>
      <PageBreadcrumb breadcrumbs={[{ title: "Dashboard", href: "/" }, { title: "Projects" }]} />
      {params.deleted === "1" && (
        <p className="border-success-500 bg-success-50 text-success-600 dark:border-success-500/30 dark:bg-success-500/15 dark:text-success-500 mb-6 rounded-lg border px-4 py-3 text-sm">
          The project and its files were deleted.
        </p>
      )}
      <div className="rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]">
        <CrudToolbar
          fields={[]}
          pageSize={query.pageSize ?? DEFAULT_PROJECT_PAGE_SIZE}
          pageSizes={PROJECT_PAGE_SIZES}
          defaultPageSize={DEFAULT_PROJECT_PAGE_SIZE}
          searchPlaceholder="Project name, owner's email or project ID"
        />
        <Suspense
          key={projectQueryParams(query).toString()}
          fallback={
            <div className="border-t border-gray-100 dark:border-white/[0.05]">
              <TableSkeleton columns={COLUMNS.length} bare />
            </div>
          }
        >
          <ProjectsTable query={query} linkUsers={can(admin, "users.view")} />
        </Suspense>
      </div>
    </>
  );
}
