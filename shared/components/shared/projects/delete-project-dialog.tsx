"use client";

import { useEffect } from "react";

type Props = {
  name: string;
  storage: string;
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

export function DeleteProjectDialog({ name, storage, pending, onConfirm, onCancel }: Props) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onCancel();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center" onClick={onCancel}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-project-title"
        onClick={(event) => event.stopPropagation()}
        className="bg-panel shadow-modal rounded-ui-lg flex w-80 flex-col gap-4 p-4"
      >
        <div className="flex flex-col gap-1">
          <span id="delete-project-title" className="text-ui-lg font-strong">
            Delete “{name}”?
          </span>
          <span className="text-muted text-pretty">
            The project and its {storage} of media will be removed. This can’t be undone.
          </span>
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="border-border-strong hover:bg-raised-hover rounded-ui h-6 border px-2"
          >
            Cancel
          </button>
          <button
            type="button"
            autoFocus
            disabled={pending}
            onClick={onConfirm}
            className="bg-danger hover:bg-danger-hover rounded-ui h-6 px-2 text-white disabled:opacity-60"
          >
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}
