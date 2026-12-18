"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { SystemSwitchKey } from "@/server/generated/prisma/client";
import { AUDIT_ACTIONS } from "@/server/modules/admin-audit/catalog";
import { SWITCH_INFO, SWITCH_NOTE_MAX_LENGTH } from "@/server/modules/system/catalog";
import { setSwitchAction } from "@admin/app/actions/system";
import FormError from "@admin/components/auth/FormError";
import ReasonField from "@admin/components/common/ReasonField";
import InputField from "@admin/components/form/InputField";
import Badge from "@admin/components/ui/badge/Badge";
import Button from "@admin/components/ui/button/Button";
import { Modal } from "@admin/components/ui/modal/Modal";

export type SwitchRow = {
  key: SystemSwitchKey;
  on: boolean;
  since: string | null;
  changedBy: string | null;
  note: string | null;
};

export default function SwitchList({ switches }: { switches: SwitchRow[] }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [open, setOpen] = useState<SwitchRow | null>(null);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  function start(row: SwitchRow) {
    setOpen(row);
    setReason("");
    setNote("");
    setError(null);
  }

  function close() {
    if (!isPending) setOpen(null);
  }

  function submit() {
    if (!open) return;
    const row = open;
    setError(null);
    startTransition(async () => {
      const result = await setSwitchAction(row.key, !row.on, reason.trim(), note.trim() || null);
      if (!result.ok) return setError(result.error);
      setOpen(null);
      router.refresh();
    });
  }

  const turningOn = open ? !open.on : false;
  const info = open ? SWITCH_INFO[open.key] : null;
  const action = turningOn ? "system.switchOn" : "system.switchOff";

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-500 dark:text-gray-400">
        Emergency switches act on the whole platform within about 15 seconds. Everything you change
        is saved in the activity log.
      </p>

      <div className="space-y-4">
        {switches.map((row) => {
          const text = SWITCH_INFO[row.key];
          return (
            <div
              key={row.key}
              className={`flex flex-col gap-4 rounded-2xl border bg-white p-5 sm:flex-row sm:items-start sm:justify-between dark:bg-white/[0.03] ${
                row.on
                  ? "border-warning-500 dark:border-warning-500/50"
                  : "border-gray-200 dark:border-gray-800"
              }`}
            >
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-medium text-gray-800 dark:text-white/90">
                    {text.title}
                  </h3>
                  <Badge size="sm" color={row.on ? "warning" : "light"}>
                    {row.on ? "On" : "Off"}
                  </Badge>
                </div>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {row.on ? text.on : text.off}
                </p>
                {row.on && row.note && (
                  <p className="text-sm text-gray-700 dark:text-gray-300">Note: {row.note}</p>
                )}
                {row.since && (
                  <p className="text-theme-xs text-gray-400 dark:text-gray-500">
                    {row.on ? "On since" : "Last turned off"} {row.since}
                    {row.changedBy && ` by ${row.changedBy}`}
                  </p>
                )}
              </div>
              <Button
                size="sm"
                variant="outline"
                className={`shrink-0 whitespace-nowrap ${row.on ? "" : "text-error-600 dark:text-error-500"}`}
                disabled={isPending}
                onClick={() => start(row)}
              >
                {row.on ? "Turn off" : text.turnOn}
              </Button>
            </div>
          );
        })}
      </div>

      <Modal isOpen={Boolean(open)} onClose={close} className="m-4 max-w-[500px]">
        <form
          className="rounded-2xl bg-white p-6 lg:p-8 dark:bg-gray-900"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <h4 className="text-xl font-semibold text-gray-800 dark:text-white/90">
            {info && (turningOn ? `${info.title}?` : `Turn off “${info.title}”?`)}
          </h4>
          <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
            {info && (turningOn ? info.on : info.off)}
          </p>
          <div className="mt-6 space-y-5">
            {turningOn && open?.key === "MAINTENANCE" && (
              <InputField
                id="switch-note"
                label="Note for users (optional)"
                hint="Shown on the maintenance page. For example: We'll be back by 23:00 UTC."
                maxLength={SWITCH_NOTE_MAX_LENGTH}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            )}
            <ReasonField
              id="switch-reason"
              rule={AUDIT_ACTIONS[action].reason}
              value={reason}
              onChange={setReason}
            />
            <FormError message={error} />
          </div>
          <div className="mt-8 flex items-center justify-end gap-3">
            <Button size="sm" variant="outline" type="button" onClick={close}>
              Cancel
            </Button>
            <Button
              size="sm"
              type="submit"
              variant={turningOn ? "danger" : "primary"}
              disabled={isPending || !reason.trim()}
            >
              {isPending ? "Saving..." : turningOn ? info?.turnOn : "Turn off"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
