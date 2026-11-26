"use client";

import { useEffect, useId, type ReactNode } from "react";

type Props = {
  title: string;
  message: ReactNode;
  children?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "brand";
  pending?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

const CONFIRM_TONES = {
  danger: "bg-danger hover:bg-danger-hover",
  brand: "bg-brand hover:bg-brand-hover",
};

export function ConfirmDialog({
  title,
  message,
  children,
  confirmLabel = "Delete",
  cancelLabel = "Cancel",
  tone = "danger",
  pending = false,
  onConfirm,
  onCancel,
}: Props) {
  const titleId = useId();

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onCancel();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  return (
    <div
      className="bg-scrim fixed inset-0 z-30 flex items-center justify-center p-4"
      onClick={onCancel}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
        className={`bg-panel shadow-modal rounded-ui-lg text-ui flex w-full flex-col gap-4 p-4 ${children ? "max-w-sm" : "max-w-80"}`}
      >
        <div className="flex flex-col gap-1">
          <span id={titleId} className="text-ui-lg font-strong">
            {title}
          </span>
          <span className="text-muted text-pretty">{message}</span>
        </div>
        {children}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="border-border-strong hover:bg-raised-hover rounded-ui h-6 border px-2"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            autoFocus
            disabled={pending}
            onClick={onConfirm}
            className={`${CONFIRM_TONES[tone]} rounded-ui h-6 px-2 text-white disabled:opacity-60`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
