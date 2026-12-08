"use client";

import { useState, type ReactNode } from "react";
import type { ReasonRule } from "@/server/modules/admin-audit/catalog";
import ReasonField from "@admin/components/common/ReasonField";
import Button from "@admin/components/ui/button/Button";
import { Modal } from "@admin/components/ui/modal/Modal";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmText?: string;
  cancelText?: string;
  variant?: "danger" | "primary";
  reason?: ReasonRule;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}

export default function ConfirmDialog({
  open,
  title,
  description,
  confirmText = "Confirm",
  cancelText = "Cancel",
  variant = "primary",
  reason = "none",
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [text, setText] = useState("");
  const [wasOpen, setWasOpen] = useState(open);

  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setText("");
  }

  const missingReason = reason === "required" && !text.trim();

  return (
    <Modal isOpen={open} onClose={onCancel} className="m-4 max-w-[500px]">
      <div className="no-scrollbar relative w-full overflow-y-auto rounded-2xl bg-white p-6 lg:p-8 dark:bg-gray-900">
        <div className="flex flex-col gap-4">
          <h4 className="text-xl font-semibold text-gray-800 dark:text-white/90">{title}</h4>

          <div className="text-sm leading-relaxed text-gray-500 dark:text-gray-400">
            {description}
          </div>

          <ReasonField rule={reason} value={text} onChange={setText} />
        </div>

        <div className="mt-8 flex items-center justify-end gap-3">
          <Button size="sm" variant="outline" onClick={onCancel}>
            {cancelText}
          </Button>
          <Button
            size="sm"
            disabled={missingReason}
            className={
              variant === "danger"
                ? "bg-error-600 hover:bg-error-500"
                : "bg-brand-500 hover:bg-brand-600 text-white"
            }
            onClick={() => onConfirm(text.trim())}
          >
            {confirmText}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
