"use client";

import { LayoutGrid, List } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useOptimistic, useState, useTransition } from "react";
import { deleteProjectAction, renameProjectAction } from "@/app/actions/projects";
import { formatBytes, formatRelativeDate } from "@/shared/lib/format";
import { cn } from "@/shared/lib/utils";
import { DeleteProjectDialog } from "./delete-project-dialog";
import { ProjectMenu } from "./project-menu";
import { RenameInput } from "./rename-input";
import type { ProjectSummary } from "./types";

type View = "grid" | "list";
type Change = { type: "rename"; id: string; name: string } | { type: "delete"; id: string };

type Props = {
  projects: ProjectSummary[];
  renameId?: string;
};

function applyChange(projects: ProjectSummary[], change: Change) {
  if (change.type === "delete") return projects.filter((p) => p.id !== change.id);
  return projects.map((p) => (p.id === change.id ? { ...p, name: change.name.trim() } : p));
}

export function ProjectsBrowser({ projects, renameId }: Props) {
  const router = useRouter();
  const [view, setView] = useState<View>("grid");
  const [filter, setFilter] = useState("");
  const [renaming, setRenaming] = useState<string | null>(renameId ?? null);
  const [deleting, setDeleting] = useState<ProjectSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [visibleProjects, applyOptimistic] = useOptimistic(projects, applyChange);

  useEffect(() => {
    if (renameId) router.replace("/", { scroll: false });
  }, [renameId, router]);

  const query = filter.trim().toLowerCase();
  const shown = query
    ? visibleProjects.filter((p) => p.name.toLowerCase().includes(query))
    : visibleProjects;

  function rename(id: string, name: string) {
    setRenaming(null);
    setError(null);
    startTransition(async () => {
      applyOptimistic({ type: "rename", id, name });
      const result = await renameProjectAction(id, name);
      if (!result.ok) setError(result.error);
    });
  }

  function confirmDelete() {
    if (!deleting) return;
    const { id } = deleting;
    setDeleting(null);
    setError(null);
    startTransition(async () => {
      applyOptimistic({ type: "delete", id });
      const result = await deleteProjectAction(id);
      if (!result.ok) setError(result.error);
    });
  }

  const cancelDelete = useCallback(() => setDeleting(null), []);

  function nameCell(project: ProjectSummary) {
    if (renaming === project.id) {
      return (
        <RenameInput
          initialName={project.name}
          onSubmit={(name) => rename(project.id, name)}
          onCancel={() => setRenaming(null)}
        />
      );
    }
    return <span className="truncate">{project.name}</span>;
  }

  function menu(project: ProjectSummary) {
    return (
      <ProjectMenu
        storage={formatBytes(project.sizeBytes)}
        onRename={() => setRenaming(project.id)}
        onDelete={() => setDeleting(project)}
      />
    );
  }

  function date(project: ProjectSummary) {
    return (
      <span className="text-subtle" suppressHydrationWarning>
        {formatRelativeDate(new Date(project.updatedAt))}
      </span>
    );
  }

  return (
    <section className="flex flex-col gap-4">
      <div className="flex h-8 items-center gap-2">
        <h1 className="text-ui-xl font-strong">Recent</h1>
        <span className="flex-1" />
        <input
          type="search"
          aria-label="Filter projects"
          placeholder="Filter"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          className="bg-raised placeholder:text-subtle hover:border-border-strong focus:border-brand rounded-ui h-6 w-40 border border-transparent px-2 outline-none"
        />
        <div className="bg-raised rounded-ui flex">
          {(
            [
              ["grid", "Grid view", LayoutGrid],
              ["list", "List view", List],
            ] as const
          ).map(([mode, label, Icon]) => (
            <button
              key={mode}
              type="button"
              title={label}
              aria-label={label}
              aria-pressed={view === mode}
              onClick={() => setView(mode)}
              className={cn(
                "rounded-ui flex size-6 items-center justify-center",
                view === mode ? "bg-raised-hover text-foreground" : "text-muted",
              )}
            >
              <Icon className="size-4" />
            </button>
          ))}
        </div>
      </div>

      {error && (
        <p role="alert" className="text-danger-text">
          {error}
        </p>
      )}

      {shown.length === 0 && (
        <p className="text-subtle py-10 text-center">
          {query ? "No projects match the filter" : "No projects"}
        </p>
      )}

      {shown.length > 0 && view === "grid" && (
        <div className="grid grid-cols-4 gap-4">
          {shown.map((project) => (
            <article key={project.id} className="flex min-w-0 flex-col gap-2">
              <div className="bg-raised hover:bg-raised-hover rounded-ui aspect-video" />
              <div className="flex items-start gap-2">
                <div className="flex min-w-0 flex-1 flex-col">
                  {nameCell(project)}
                  {date(project)}
                </div>
                {menu(project)}
              </div>
            </article>
          ))}
        </div>
      )}

      {shown.length > 0 && view === "list" && (
        <div role="table" className="flex flex-col">
          <div
            role="row"
            className="border-border text-subtle grid h-6 grid-cols-[48px_minmax(0,1fr)_80px_80px_80px_120px_24px] items-center gap-4 border-b px-2"
          >
            <span />
            <span>Name</span>
            <span>Duration</span>
            <span>Clips</span>
            <span>Size</span>
            <span>Modified</span>
            <span />
          </div>
          {shown.map((project) => (
            <div
              key={project.id}
              role="row"
              className="hover:bg-raised rounded-ui grid h-10 grid-cols-[48px_minmax(0,1fr)_80px_80px_80px_120px_24px] items-center gap-4 px-2"
            >
              <div className="bg-raised-hover h-[27px] w-12 rounded-[2px]" />
              <div className="flex min-w-0">{nameCell(project)}</div>
              <span className="text-muted">—</span>
              <span className="text-muted">—</span>
              <span className="text-muted">{formatBytes(project.sizeBytes)}</span>
              {date(project)}
              {menu(project)}
            </div>
          ))}
        </div>
      )}

      {deleting && (
        <DeleteProjectDialog
          name={deleting.name}
          storage={formatBytes(deleting.sizeBytes)}
          pending={pending}
          onConfirm={confirmDelete}
          onCancel={cancelDelete}
        />
      )}
    </section>
  );
}
