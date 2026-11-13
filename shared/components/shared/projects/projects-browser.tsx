"use client";

import { Check, LayoutGrid, List } from "lucide-react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useOptimistic, useState, useTransition } from "react";
import {
  deleteProjectsAction,
  moveProjectsAction,
  moveProjectsToNewFolderAction,
  renameProjectAction,
} from "@/app/actions/projects";
import { editorUrl } from "@/shared/lib/editor-url";
import type { FolderItem } from "@/shared/lib/folder-tree";
import { formatBytes, formatDuration, formatRelativeDate } from "@/shared/lib/format";
import { cn } from "@/shared/lib/utils";
import { ConfirmDialog } from "../confirm-dialog";
import { ItemMenu } from "../item-menu";
import { NameInput } from "../name-input";
import { SelectionBar } from "./selection-bar";
import type { ProjectSummary } from "./types";
import { rememberProjectsView, type ProjectsView } from "./view";

type Change = { type: "rename"; id: string; name: string } | { type: "remove"; ids: string[] };

type Props = {
  projects: ProjectSummary[];
  folder: { id: string; name: string } | null;
  folders: FolderItem[];
  renameId?: string;
  initialView: ProjectsView;
  serviceAccount?: { query: string; truncated: boolean };
};

function applyChange(projects: ProjectSummary[], change: Change) {
  if (change.type === "remove") return projects.filter((p) => !change.ids.includes(p.id));
  return projects.map((p) => (p.id === change.id ? { ...p, name: change.name.trim() } : p));
}

function deleteWording(projects: ProjectSummary[]) {
  const storage = formatBytes(projects.reduce((sum, p) => sum + p.sizeBytes, 0));
  if (projects.length === 1) {
    return {
      title: `Delete “${projects[0].name}”?`,
      message: `The project and its ${storage} of media will be removed. This can’t be undone.`,
    };
  }
  return {
    title: `Delete ${projects.length} projects?`,
    message: `The projects and their ${storage} of media will be removed. This can’t be undone.`,
  };
}

export function ProjectsBrowser({
  projects,
  folder,
  folders,
  renameId,
  initialView,
  serviceAccount,
}: Props) {
  const router = useRouter();
  const [view, setView] = useState(initialView);
  const [filter, setFilter] = useState(serviceAccount?.query ?? "");
  const [renaming, setRenaming] = useState<string | null>(renameId ?? null);
  const [deleting, setDeleting] = useState<ProjectSummary[] | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [visibleProjects, applyOptimistic] = useOptimistic(projects, applyChange);
  const home = folder ? `/?folder=${folder.id}` : "/";

  useEffect(() => {
    if (renameId) router.replace(home, { scroll: false });
  }, [renameId, home, router]);

  const searched = serviceAccount?.query;
  useEffect(() => {
    if (searched === undefined) return;
    const text = filter.trim();
    if (text === searched) return;
    const timer = setTimeout(() => {
      router.replace(text ? `/?q=${encodeURIComponent(text)}` : "/", { scroll: false });
    }, 300);
    return () => clearTimeout(timer);
  }, [searched, filter, router]);

  const query = filter.trim().toLowerCase();
  const shown = query
    ? visibleProjects.filter(
        (p) => p.name.toLowerCase().includes(query) || p.ownerEmail?.toLowerCase().includes(query),
      )
    : visibleProjects;

  function stopSelecting() {
    setSelecting(false);
    setPicked([]);
  }

  function toggle(id: string) {
    if (!selecting || renaming === id) return;
    setPicked((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }

  function openOrToggle(id: string) {
    if (selecting) return toggle(id);
    if (renaming === id) return;
    window.location.assign(editorUrl(id));
  }

  function act(task: () => Promise<{ ok: true } | { ok: false; error: string }>, change?: Change) {
    setError(null);
    startTransition(async () => {
      if (change) applyOptimistic(change);
      const result = await task();
      if (!result.ok) setError(result.error);
    });
  }

  function rename(id: string, name: string) {
    setRenaming(null);
    act(() => renameProjectAction(id, name), { type: "rename", id, name });
  }

  function confirmDelete() {
    if (!deleting) return;
    const ids = deleting.map((p) => p.id);
    setDeleting(null);
    stopSelecting();
    act(() => deleteProjectsAction(ids), { type: "remove", ids });
  }

  function move(folderId: string | null) {
    const ids = picked;
    stopSelecting();
    const leavesView = folder !== null && folderId !== folder.id;
    act(() => moveProjectsAction(ids, folderId), leavesView ? { type: "remove", ids } : undefined);
  }

  function newFolder(name: string) {
    const ids = picked;
    stopSelecting();
    setError(null);
    startTransition(async () => {
      const result = await moveProjectsToNewFolderAction(ids, name);
      if (!result.ok) return setError(result.error);
      router.push(`/?folder=${result.data}`);
    });
  }

  const cancelDelete = useCallback(() => setDeleting(null), []);

  function nameCell(project: ProjectSummary) {
    if (renaming === project.id) {
      return (
        <NameInput
          label="Project name"
          initialName={project.name}
          onSubmit={(name) => rename(project.id, name)}
          onCancel={() => setRenaming(null)}
        />
      );
    }
    return <span className="truncate">{project.name}</span>;
  }

  function owner(project: ProjectSummary) {
    if (!project.ownerEmail) return null;
    return <span className="text-subtle truncate">{project.ownerEmail}</span>;
  }

  function menu(project: ProjectSummary) {
    return (
      <ItemMenu
        label={`Actions for ${project.name}`}
        info={{ title: "Storage", value: formatBytes(project.sizeBytes) }}
        onRename={() => setRenaming(project.id)}
        onDelete={() => setDeleting([project])}
      />
    );
  }

  function checkbox(selected: boolean, className: string) {
    if (!selecting) return null;
    return (
      <span
        aria-hidden
        className={cn(
          "absolute flex size-3 items-center justify-center rounded-[2px] border text-white",
          selected ? "bg-brand border-brand" : "border-subtle",
          className,
        )}
      >
        {selected && <Check className="size-2.5" strokeWidth={3} />}
      </span>
    );
  }

  function cover(project: ProjectSummary, sizes: string) {
    if (!project.coverUrl) return null;
    return (
      <Image
        src={project.coverUrl}
        alt=""
        fill
        unoptimized
        sizes={sizes}
        draggable={false}
        className="object-contain"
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

  const emptyText = query
    ? "No projects match the filter"
    : folder
      ? "This folder is empty"
      : "No projects";
  const deletingText = deleting && deleteWording(deleting);

  return (
    <section className="flex flex-col gap-4">
      <div className="flex h-8 items-center gap-2">
        <h1 className="text-ui-xl font-strong truncate">
          {folder?.name ?? (serviceAccount ? "All projects" : "Recent")}
        </h1>
        <span className="flex-1" />
        {!serviceAccount && (
          <button
            type="button"
            aria-pressed={selecting}
            onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
            className={cn(
              "border-border-strong hover:bg-raised-hover rounded-ui flex h-6 items-center border px-2 whitespace-nowrap",
              selecting ? "bg-raised text-foreground" : "text-muted",
            )}
          >
            {selecting ? "Done" : "Select"}
          </button>
        )}
        <input
          type="search"
          aria-label={serviceAccount ? "Search projects" : "Filter projects"}
          placeholder={serviceAccount ? "Search name or owner email" : "Filter"}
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
              onClick={() => {
                setView(mode);
                rememberProjectsView(mode);
              }}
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

      {serviceAccount?.truncated && (
        <p className="text-subtle">
          Showing the {projects.length} most recently changed projects. Search to find others.
        </p>
      )}

      {shown.length === 0 && <p className="text-subtle py-10 text-center">{emptyText}</p>}

      {shown.length > 0 && view === "grid" && (
        <div className="grid grid-cols-4 gap-4">
          {shown.map((project) => {
            const selected = picked.includes(project.id);
            return (
              <article
                key={project.id}
                onClick={() => openOrToggle(project.id)}
                className="flex min-w-0 cursor-pointer flex-col gap-2"
              >
                <div
                  className={cn(
                    "rounded-ui relative aspect-video overflow-hidden border",
                    project.coverUrl ? "bg-black" : "bg-raised hover:bg-raised-hover",
                    selected ? "border-brand" : "border-transparent",
                  )}
                >
                  {cover(project, "25vw")}
                  {checkbox(selected, "top-2 left-2")}
                </div>
                <div className="flex items-start gap-2">
                  <div className="flex min-w-0 flex-1 flex-col">
                    {nameCell(project)}
                    {owner(project)}
                    {date(project)}
                  </div>
                  {menu(project)}
                </div>
              </article>
            );
          })}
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
          {shown.map((project) => {
            const selected = picked.includes(project.id);
            return (
              <div
                key={project.id}
                role="row"
                aria-selected={selecting ? selected : undefined}
                onClick={() => openOrToggle(project.id)}
                className={cn(
                  "hover:bg-raised rounded-ui grid h-10 cursor-pointer grid-cols-[48px_minmax(0,1fr)_80px_80px_80px_120px_24px] items-center gap-4 px-2",
                  selected && "bg-raised",
                )}
              >
                <div
                  className={cn(
                    "relative h-[27px] w-12 overflow-hidden rounded-[2px]",
                    project.coverUrl ? "bg-black" : "bg-raised-hover",
                  )}
                >
                  {cover(project, "48px")}
                  {checkbox(selected, "top-[7px] left-[18px]")}
                </div>
                <div className="flex min-w-0 flex-col">
                  {nameCell(project)}
                  {owner(project)}
                </div>
                <span className="text-muted">{formatDuration(project.durationMs)}</span>
                <span className="text-muted">{project.clipCount ?? "—"}</span>
                <span className="text-muted">{formatBytes(project.sizeBytes)}</span>
                {date(project)}
                {menu(project)}
              </div>
            );
          })}
        </div>
      )}

      {selecting && picked.length > 0 && (
        <SelectionBar
          count={picked.length}
          folders={folders}
          currentFolderId={folder?.id ?? null}
          disabled={pending}
          onNewFolder={newFolder}
          onMove={move}
          onDelete={() => setDeleting(visibleProjects.filter((p) => picked.includes(p.id)))}
          onClear={() => setPicked([])}
        />
      )}

      {deleting && deletingText && (
        <ConfirmDialog
          title={deletingText.title}
          message={deletingText.message}
          pending={pending}
          onConfirm={confirmDelete}
          onCancel={cancelDelete}
        />
      )}
    </section>
  );
}
