"use client";

import type { ReactNode } from "react";
import Button from "@admin/components/ui/button/Button";
import { Modal } from "@admin/components/ui/modal/Modal";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmText?: string;
  cancelText?: string;
  variant?: "danger" | "primary";
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ConfirmDialog({
  open,
  title,
  description,
  confirmText = "Confirm",
  cancelText = "Cancel",
  variant = "primary",
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Modal isOpen={open} onClose={onCancel} className="m-4 max-w-[500px]">
      <div className="no-scrollbar relative w-full overflow-y-auto rounded-2xl bg-white p-6 lg:p-8 dark:bg-gray-900">
        <div className="flex flex-col gap-4">
          <h4 className="text-xl font-semibold text-gray-800 dark:text-white/90">{title}</h4>

          <div className="text-sm leading-relaxed text-gray-500 dark:text-gray-400">
            {description}
          </div>
        </div>

        <div className="mt-8 flex items-center justify-end gap-3">
          <Button size="sm" variant="outline" onClick={onCancel}>
            {cancelText}
          </Button>
          <Button
            size="sm"
            className={
              variant === "danger"
                ? "bg-error-600 hover:bg-error-500"
                : "bg-brand-500 hover:bg-brand-600 text-white"
            }
            onClick={onConfirm}
          >
            {confirmText}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
