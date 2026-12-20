"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { AUDIT_ACTIONS } from "@/server/modules/admin-audit/catalog";
import FormError from "@admin/components/auth/FormError";
import ConfirmDialog from "@admin/components/common/ConfirmDialog";
import Button from "@admin/components/ui/button/Button";
import { deleteFileAction, deleteProjectAction } from "@admin/app/actions/projects";

export function DeleteProjectButton({
  projectId,
  name,
  files,
  size,
  ownerEmail,
}: {
  projectId: string;
  name: string;
  files: number;
  size: string;
  ownerEmail: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = (reason: string) => {
    setOpen(false);
    setError(null);
    startTransition(async () => {
      const result = await deleteProjectAction(projectId, reason);
      if (!result.ok) return setError(result.error);
      router.push("/projects?deleted=1");
    });
  };

  return (
    <div className="flex flex-col items-end gap-2">
      <Button
        size="sm"
        variant="danger"
        startIcon={<Trash2 className="h-4 w-4" />}
        disabled={isPending}
        onClick={() => setOpen(true)}
      >
        {isPending ? "Deleting..." : "Delete project"}
      </Button>
      <FormError message={error} />
      <ConfirmDialog
        open={open}
        title="Delete the project?"
        description={
          <>
            &ldquo;{name}&rdquo; of {ownerEmail} with {files === 1 ? "1 file" : `${files} files`} (
            {size}) is deleted for good, together with its edit history. The space goes back to the
            user. This can&apos;t be undone.
          </>
        }
        confirmText="Delete project"
        variant="danger"
        reason={AUDIT_ACTIONS["project.delete"].reason}
        onConfirm={confirm}
        onCancel={() => setOpen(false)}
      />
    </div>
  );
}

export function DeleteFileButton({
  projectId,
  assetId,
  name,
  disabled,
}: {
  projectId: string;
  assetId: string;
  name: string;
  disabled: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = (reason: string) => {
    setOpen(false);
    setError(null);
    startTransition(async () => {
      const result = await deleteFileAction(projectId, assetId, reason);
      if (!result.ok) return setError(result.error);
      router.refresh();
    });
  };

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={disabled || isPending}
        title={disabled ? "The file is still uploading" : undefined}
        onClick={() => setOpen(true)}
      >
        {isPending ? "Deleting..." : "Delete"}
      </Button>
      {error && <span className="text-error-600 dark:text-error-500 block text-xs">{error}</span>}
      <ConfirmDialog
        open={open}
        title="Delete the file?"
        description={
          <>
            &ldquo;{name}&rdquo; is deleted with its proxies, thumbnails and waveform. The space
            goes back to the user. This can&apos;t be undone.
          </>
        }
        confirmText="Delete file"
        variant="danger"
        reason={AUDIT_ACTIONS["project.deleteFile"].reason}
        onConfirm={confirm}
        onCancel={() => setOpen(false)}
      />
    </>
  );
}
