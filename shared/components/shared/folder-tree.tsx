"use client";

import { Folder, Layers, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useState, useTransition } from "react";
import { createFolderAction, deleteFolderAction, renameFolderAction } from "@/app/actions/folders";
import { flattenFolders, type FolderItem, type FolderRow } from "@/shared/lib/folder-tree";
import { cn } from "@/shared/lib/utils";
import { ConfirmDialog } from "./confirm-dialog";
import { ItemMenu } from "./item-menu";
import { NameInput } from "./name-input";

type Props = {
  folders: FolderItem[];
  totalProjects: number;
};

const indent = (depth: number) => ({ paddingLeft: 8 + depth * 16 });

function draftPosition(rows: FolderRow[], parentId: string | null) {
  if (!parentId) return { index: rows.length, depth: 0 };
  const start = rows.findIndex((row) => row.id === parentId);
  if (start === -1) return { index: rows.length, depth: 0 };
  let index = start + 1;
  while (index < rows.length && rows[index].depth > rows[start].depth) index++;
  return { index, depth: rows[start].depth + 1 };
}

function descendantsOf(rows: FolderRow[], id: string) {
  const start = rows.findIndex((row) => row.id === id);
  const result: string[] = [];
  for (let i = start + 1; i < rows.length && rows[i].depth > rows[start].depth; i++) {
    result.push(rows[i].id);
  }
  return result;
}

export function FolderTree({ folders, totalProjects }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const activeId = pathname === "/" ? searchParams.get("folder") : null;

  const [draftParent, setDraftParent] = useState<string | null | undefined>(undefined);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<FolderRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const rows = flattenFolders(folders);
  const draft = draftParent === undefined ? null : draftPosition(rows, draftParent);

  function create(name: string) {
    const parentId = draftParent ?? null;
    setDraftParent(undefined);
    setError(null);
    startTransition(async () => {
      const result = await createFolderAction(name, parentId);
      if (!result.ok) return setError(result.error);
      router.push(`/?folder=${result.data}`);
    });
  }

  function rename(id: string, name: string) {
    setRenaming(null);
    setError(null);
    startTransition(async () => {
      const result = await renameFolderAction(id, name);
      if (!result.ok) setError(result.error);
    });
  }

  function confirmDelete() {
    if (!deleting) return;
    const removed = [deleting.id, ...descendantsOf(rows, deleting.id)];
    const id = deleting.id;
    setDeleting(null);
    setError(null);
    startTransition(async () => {
      const result = await deleteFolderAction(id);
      if (!result.ok) return setError(result.error);
      if (activeId && removed.includes(activeId)) router.push("/");
    });
  }

  const cancelDelete = useCallback(() => setDeleting(null), []);

  const draftRow = draft && (
    <div key="draft" className="flex h-8 items-center gap-2 pr-1" style={indent(draft.depth)}>
      <Folder className="text-muted size-4 flex-none" />
      <NameInput
        label="Folder name"
        placeholder="Folder name"
        submitUnchanged
        onSubmit={create}
        onCancel={() => setDraftParent(undefined)}
      />
    </div>
  );

  const items = rows.map((row) =>
    renaming === row.id ? (
      <div key={row.id} className="flex h-8 items-center gap-2 pr-1" style={indent(row.depth)}>
        <Folder className="text-muted size-4 flex-none" />
        <NameInput
          label="Folder name"
          initialName={row.name}
          onSubmit={(name) => rename(row.id, name)}
          onCancel={() => setRenaming(null)}
        />
      </div>
    ) : (
      <div
        key={row.id}
        className={cn(
          "group hover:bg-raised hover:text-foreground rounded-ui flex h-8 items-center pr-1",
          activeId === row.id ? "bg-raised text-foreground" : "text-muted",
        )}
      >
        <Link
          href={`/?folder=${row.id}`}
          aria-current={activeId === row.id ? "page" : undefined}
          style={indent(row.depth)}
          className="flex h-full min-w-0 flex-1 items-center gap-2"
        >
          <Folder className="size-4 flex-none" />
          <span className="min-w-0 flex-1 truncate">{row.name}</span>
          <span className="text-subtle pr-1 group-hover:hidden">{row.projectCount || ""}</span>
        </Link>
        <ItemMenu
          label={`Folder actions for ${row.name}`}
          className="hidden group-hover:flex"
          onRename={() => setRenaming(row.id)}
          onDelete={() => setDeleting(row)}
        />
      </div>
    ),
  );
  if (draft && draftRow) items.splice(draft.index, 0, draftRow);

  const hasSubfolders = deleting ? descendantsOf(rows, deleting.id).length > 0 : false;

  return (
    <div className="flex flex-col">
      <div className="text-muted font-strong flex h-8 items-center px-2">
        <span className="flex-1">Folders</span>
        <button
          type="button"
          title="New folder"
          aria-label="New folder"
          disabled={pending}
          onClick={() => setDraftParent(activeId)}
          className="hover:bg-raised-hover rounded-ui -mr-1 flex size-6 items-center justify-center"
        >
          <Plus className="size-4" />
        </button>
      </div>

      <Link
        href="/"
        aria-current={pathname === "/" && !activeId ? "page" : undefined}
        className={cn(
          "hover:bg-raised hover:text-foreground rounded-ui flex h-8 items-center gap-2 px-2",
          pathname === "/" && !activeId ? "bg-raised text-foreground" : "text-muted",
        )}
      >
        <Layers className="size-4 flex-none" />
        <span className="min-w-0 flex-1 truncate">All projects</span>
        <span className="text-subtle">{totalProjects}</span>
      </Link>

      {items}

      {error && (
        <p role="alert" className="text-danger-text px-2 pt-1">
          {error}
        </p>
      )}

      {deleting && (
        <ConfirmDialog
          title={`Delete folder “${deleting.name}”?`}
          message={
            hasSubfolders
              ? "Its subfolders will be deleted too. Projects inside will stay in All projects."
              : "Projects inside will stay in All projects."
          }
          pending={pending}
          onConfirm={confirmDelete}
          onCancel={cancelDelete}
        />
      )}
    </div>
  );
}
