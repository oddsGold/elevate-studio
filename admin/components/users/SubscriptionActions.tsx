"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AUDIT_ACTIONS } from "@/server/modules/admin-audit/catalog";
import FormError from "@admin/components/auth/FormError";
import ConfirmDialog from "@admin/components/common/ConfirmDialog";
import Button from "@admin/components/ui/button/Button";
import {
  cancelAtPeriodEndAction,
  cancelNowAction,
  resumeAction,
  retryPaymentAction,
} from "@admin/app/actions/billing";

export type SubscriptionPermissions = {
  cancelAtPeriodEnd: boolean;
  cancelNow: boolean;
  retry: boolean;
};

type Confirm = "cancelAtPeriodEnd" | "resume" | "cancelNow" | "retry";

export default function SubscriptionActions({
  userId,
  email,
  status,
  cancelAtPeriodEnd,
  periodEnd,
  planChange,
  can,
}: {
  userId: string;
  email: string;
  status: "TRIALING" | "ACTIVE" | "PAST_DUE";
  cancelAtPeriodEnd: boolean;
  periodEnd: string;
  planChange: boolean;
  can: SubscriptionPermissions;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  const changeNote = planChange ? " The planned plan change is dropped." : "";
  const texts: Record<
    Confirm,
    {
      title: string;
      description: string;
      button: string;
      action: keyof typeof AUDIT_ACTIONS;
      danger?: boolean;
    }
  > = {
    cancelAtPeriodEnd: {
      title: "Cancel at the end of the period?",
      description: `${email} keeps the plan until ${periodEnd}, then the subscription ends and Whop stops charging. Nothing is refunded.${changeNote}`,
      button: "Cancel at period end",
      action: "billing.cancelAtPeriodEnd",
    },
    resume: {
      title: "Resume the subscription?",
      description: `The cancellation is undone: Whop charges ${email} again on ${periodEnd}.`,
      button: "Resume",
      action: "billing.resume",
    },
    cancelNow: {
      title: "Cancel the subscription right away?",
      description: `${email} loses the plan now: new projects and uploads stop, and files are deleted after 7 days unless they subscribe again. Nothing is refunded — refund a payment separately in Payments.${changeNote}`,
      button: "Cancel now",
      action: "billing.cancelNow",
      danger: true,
    },
    retry: {
      title: "Retry the failed payment?",
      description: `Whop charges the card of ${email} again for the overdue payment.`,
      button: "Retry payment",
      action: "billing.retry",
    },
  };

  const run = (kind: Confirm, reason: string) => {
    setConfirm(null);
    setError(null);
    setNotice(null);
    startTransition(async () => {
      if (kind === "retry") {
        const result = await retryPaymentAction(userId, reason);
        if (!result.ok) return setError(result.error);
        if (result.data.status === "failed") {
          setError(`The card was declined again: ${result.data.message}`);
        } else {
          setNotice(
            result.data.status === "paid"
              ? "The payment went through. The subscription is active again."
              : "The bank asked the user to confirm the payment. Whop finishes it once they do.",
          );
        }
        router.refresh();
        return;
      }
      const action =
        kind === "cancelAtPeriodEnd"
          ? cancelAtPeriodEndAction
          : kind === "resume"
            ? resumeAction
            : cancelNowAction;
      const result = await action(userId, reason);
      if (!result.ok) return setError(result.error);
      setNotice(
        kind === "cancelAtPeriodEnd"
          ? `The subscription ends on ${periodEnd}.`
          : kind === "resume"
            ? "The subscription renews again."
            : "The subscription was cancelled.",
      );
      router.refresh();
    });
  };

  const current = confirm ? texts[confirm] : null;

  return (
    <div className="mb-5 space-y-3">
      <div className="flex flex-wrap gap-3">
        {can.retry && status === "PAST_DUE" && !planChange && (
          <Button
            size="sm"
            variant="outline"
            disabled={isPending}
            onClick={() => setConfirm("retry")}
          >
            Retry payment
          </Button>
        )}
        {can.cancelAtPeriodEnd &&
          (cancelAtPeriodEnd ? (
            <Button
              size="sm"
              variant="outline"
              disabled={isPending}
              onClick={() => setConfirm("resume")}
            >
              Resume
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={isPending}
              onClick={() => setConfirm("cancelAtPeriodEnd")}
            >
              Cancel at period end
            </Button>
          ))}
        {can.cancelNow && (
          <Button
            size="sm"
            variant="outline"
            disabled={isPending}
            onClick={() => setConfirm("cancelNow")}
          >
            Cancel now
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
        open={Boolean(current)}
        title={current?.title ?? ""}
        description={current?.description ?? ""}
        confirmText={current?.button ?? ""}
        variant={current?.danger ? "danger" : "primary"}
        reason={current ? AUDIT_ACTIONS[current.action].reason : "none"}
        onConfirm={(reason) => confirm && run(confirm, reason)}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}
