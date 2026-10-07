"use client";

import { Folder, Layers } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { useDismiss } from "@/shared/hooks/use-dismiss";
import { flattenFolders, type FolderItem } from "@/shared/lib/folder-tree";
import { cn } from "@/shared/lib/utils";
import { MenuPanel } from "../menu";
import { NameInput } from "../name-input";

type Props = {
  count: number;
  folders: FolderItem[];
  currentFolderId: string | null;
  disabled: boolean;
  onNewFolder: (name: string) => void;
  onMove: (folderId: string | null) => void;
  onDelete: () => void;
  onClear: () => void;
};

const button =
  "hover:bg-raised-hover rounded-ui flex h-6 items-center px-2 whitespace-nowrap disabled:opacity-60";

export function SelectionBar({
  count,
  folders,
  currentFolderId,
  disabled,
  onNewFolder,
  onMove,
  onDelete,
  onClear,
}: Props) {
  const [naming, setNaming] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const moveRef = useRef<HTMLDivElement>(null);
  const closeMove = useCallback(() => setMoveOpen(false), []);
  useDismiss(moveRef, moveOpen, closeMove);

  return (
    <div
      role="toolbar"
      aria-label="Selected projects"
      className="bg-panel shadow-menu rounded-ui-lg fixed bottom-4 left-[calc(50%+120px)] z-20 flex -translate-x-1/2 items-center gap-2 p-2"
    >
      <span className="px-2 whitespace-nowrap">{count} selected</span>

      {naming ? (
        <div className="w-44">
          <NameInput
            label="New folder name"
            placeholder="Folder name"
            submitUnchanged
            onSubmit={(name) => {
              setNaming(false);
              onNewFolder(name);
            }}
            onCancel={() => setNaming(false)}
          />
        </div>
      ) : (
        <button
          type="button"
          disabled={disabled}
          onClick={() => setNaming(true)}
          className={button}
        >
          New folder
        </button>
      )}

      <div ref={moveRef} className="relative">
        <button
          type="button"
          disabled={disabled}
          aria-haspopup="menu"
          aria-expanded={moveOpen}
          onClick={() => setMoveOpen((open) => !open)}
          className={cn(button, moveOpen && "bg-raised-hover")}
        >
          Move to
        </button>
        {moveOpen && (
          <MenuPanel className="bottom-8 left-0 max-h-72 w-56 overflow-y-auto">
            {[{ id: null, name: "All projects", depth: 0 }, ...flattenFolders(folders)].map(
              (folder) => (
                <button
                  key={folder.id ?? "all"}
                  type="button"
                  role="menuitem"
                  disabled={currentFolderId !== null && folder.id === currentFolderId}
                  onClick={() => {
                    setMoveOpen(false);
                    onMove(folder.id);
                  }}
                  style={{ paddingLeft: 8 + folder.depth * 16 }}
                  className="hover:bg-raised-hover disabled:text-subtle flex h-6 w-full items-center gap-2 pr-2 text-left disabled:hover:bg-transparent"
                >
                  {folder.id ? (
                    <Folder className="size-4 flex-none" />
                  ) : (
                    <Layers className="size-4 flex-none" />
                  )}
                  <span className="truncate">{folder.name}</span>
                </button>
              ),
            )}
          </MenuPanel>
        )}
      </div>

      <button
        type="button"
        disabled={disabled}
        onClick={onDelete}
        className={cn(button, "text-danger-text")}
      >
        Delete
      </button>

      <button type="button" onClick={onClear} className={cn(button, "text-muted")}>
        Clear
      </button>
    </div>
  );
}
