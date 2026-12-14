"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AUDIT_ACTIONS } from "@/server/modules/admin-audit/catalog";
import FormError from "@admin/components/auth/FormError";
import ConfirmDialog from "@admin/components/common/ConfirmDialog";
import ReasonField from "@admin/components/common/ReasonField";
import InputField from "@admin/components/form/InputField";
import Select from "@admin/components/form/Select";
import { formatCost } from "@admin/components/dashboard/format";
import Button from "@admin/components/ui/button/Button";
import { Modal } from "@admin/components/ui/modal/Modal";
import { adjustUsageAction, freeResetAction, type UsageDirection } from "@admin/app/actions/users";

const DIRECTIONS = [
  { value: "giveBack", label: "Give back" },
  { value: "charge", label: "Charge" },
];

const percentText = (value: number) => `${Math.round(value * 10) / 10}%`;

export default function UsageActions({
  userId,
  budgetMicroUsd,
  usedMicroUsd,
  canAdjust,
  canReset,
}: {
  userId: string;
  budgetMicroUsd: number;
  usedMicroUsd: number;
  canAdjust: boolean;
  canReset: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adjusting, setAdjusting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [direction, setDirection] = useState<UsageDirection>("giveBack");
  const [percent, setPercent] = useState("");
  const [reason, setReason] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const usedPercent = budgetMicroUsd > 0 ? (usedMicroUsd / budgetMicroUsd) * 100 : 0;
  const value = Number(percent);
  const valid = Number.isFinite(value) && value > 0 && value <= 100;
  const change = valid ? (direction === "giveBack" ? -Math.min(value, usedPercent) : value) : 0;

  const closeAdjust = () => {
    setAdjusting(false);
    setDirection("giveBack");
    setPercent("");
    setReason("");
    setFormError(null);
  };

  const adjust = () => {
    setFormError(null);
    if (!valid) {
      setFormError("Enter a share from 0.1 to 100%.");
      return;
    }
    startTransition(async () => {
      const result = await adjustUsageAction(userId, { direction, percent: value }, reason);
      if (!result.ok) {
        setFormError(result.error);
        return;
      }
      closeAdjust();
      setError(null);
      setNotice("The weekly usage was corrected.");
      router.refresh();
    });
  };

  const reset = (text: string) => {
    setResetting(false);
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const result = await freeResetAction(userId, text);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setNotice("The week was reset for free.");
      router.refresh();
    });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3">
        {canAdjust && (
          <Button
            size="sm"
            variant="outline"
            disabled={isPending}
            onClick={() => setAdjusting(true)}
          >
            Adjust usage
          </Button>
        )}
        {canReset && (
          <Button
            size="sm"
            variant="outline"
            disabled={isPending || usedMicroUsd <= 0}
            onClick={() => setResetting(true)}
          >
            Free reset
          </Button>
        )}
      </div>
      <FormError message={error} />
      {notice && (
        <p className="border-success-500 bg-success-50 text-success-600 dark:border-success-500/30 dark:bg-success-500/15 dark:text-success-500 rounded-lg border px-4 py-3 text-sm">
          {notice}
        </p>
      )}

      <ConfirmDialog
        open={resetting}
        title="Reset the week for free?"
        description={`This clears ${percentText(usedPercent)} (${formatCost(usedMicroUsd)}) used this week, as if the user bought a reset. They don't pay for it.`}
        confirmText="Reset the week"
        reason={AUDIT_ACTIONS["usage.freeReset"].reason}
        onConfirm={reset}
        onCancel={() => setResetting(false)}
      />

      <Modal isOpen={adjusting} onClose={closeAdjust} className="m-4 max-w-[500px]">
        <form
          className="rounded-2xl bg-white p-6 lg:p-8 dark:bg-gray-900"
          onSubmit={(event) => {
            event.preventDefault();
            adjust();
          }}
        >
          <h4 className="text-xl font-semibold text-gray-800 dark:text-white/90">
            Adjust the weekly usage
          </h4>
          <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
            Used now: {percentText(usedPercent)} of the week ({formatCost(usedMicroUsd)} of{" "}
            {formatCost(budgetMicroUsd)}).
          </p>
          <div className="mt-6 space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Select
                id="adjust-direction"
                label="Change"
                options={DIRECTIONS}
                value={direction}
                onChange={(next) => setDirection(next as UsageDirection)}
              />
              <InputField
                id="adjust-percent"
                type="number"
                label="Share of the week, %"
                min={0.1}
                max={100}
                step={0.1}
                value={percent}
                onChange={(event) => setPercent(event.target.value)}
                autoFocus
              />
            </div>
            {valid && (
              <p className="text-sm text-gray-500 dark:text-gray-400">
                {direction === "giveBack" ? "Gives back" : "Charges"}{" "}
                {percentText(Math.abs(change))} (
                {formatCost((Math.abs(change) / 100) * budgetMicroUsd)}
                ). Used after: {percentText(usedPercent + change)}.
              </p>
            )}
            <ReasonField
              id="adjust-reason"
              rule={AUDIT_ACTIONS["usage.adjust"].reason}
              value={reason}
              onChange={setReason}
            />
            <FormError message={formError} />
          </div>
          <div className="mt-8 flex items-center justify-end gap-3">
            <Button size="sm" variant="outline" type="button" onClick={closeAdjust}>
              Cancel
            </Button>
            <Button size="sm" type="submit" disabled={isPending || !valid || !reason.trim()}>
              {isPending ? "Saving..." : "Save"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
