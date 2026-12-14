"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AUDIT_ACTIONS } from "@/server/modules/admin-audit/catalog";
import FormError from "@admin/components/auth/FormError";
import ConfirmDialog from "@admin/components/common/ConfirmDialog";
import ReasonField from "@admin/components/common/ReasonField";
import InputField from "@admin/components/form/InputField";
import Select from "@admin/components/form/Select";
import Alert from "@admin/components/ui/alert/Alert";
import Button from "@admin/components/ui/button/Button";
import { Modal } from "@admin/components/ui/modal/Modal";
import { grantAccessAction, revokeAccessAction } from "@admin/app/actions/users";

type Plan = "PLUS" | "PRO" | "MAX" | "UNLIMITED";

const PLANS = [
  { value: "PLUS", label: "Plus" },
  { value: "PRO", label: "Pro" },
  { value: "MAX", label: "Max" },
  { value: "UNLIMITED", label: "Unlimited — no weekly limit" },
];

const today = () => new Date().toISOString().slice(0, 10);

export default function AccessActions({
  userId,
  email,
  emailVerified,
  activePlan,
  paysForSubscription,
}: {
  userId: string;
  email: string;
  emailVerified: boolean;
  activePlan: string | null;
  paysForSubscription: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [giving, setGiving] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [plan, setPlan] = useState<Plan | "">("");
  const [endsOn, setEndsOn] = useState("");
  const [reason, setReason] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const closeGive = () => {
    setGiving(false);
    setPlan("");
    setEndsOn("");
    setReason("");
    setFormError(null);
  };

  const give = () => {
    setFormError(null);
    if (!plan) {
      setFormError("Choose a plan.");
      return;
    }
    startTransition(async () => {
      const result = await grantAccessAction(userId, { plan, endsOn: endsOn || null }, reason);
      if (!result.ok) {
        setFormError(result.error);
        return;
      }
      const notes = [
        ...(result.data.replaced ? ["it replaced the earlier free access"] : []),
        ...(result.data.emailVerified
          ? []
          : ["it starts working once the user verifies their email"]),
        ...(result.data.paidSubscription
          ? ["their paid subscription keeps charging until it is cancelled"]
          : []),
      ];
      closeGive();
      setError(null);
      setNotice(`Free access was given.${notes.length ? ` Note: ${notes.join("; ")}.` : ""}`);
      router.refresh();
    });
  };

  const revoke = (text: string) => {
    setRevoking(false);
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const result = await revokeAccessAction(userId, text);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setNotice("Free access was taken away.");
      router.refresh();
    });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3">
        <Button size="sm" variant="outline" disabled={isPending} onClick={() => setGiving(true)}>
          {activePlan ? "Change access" : "Give access"}
        </Button>
        {activePlan && (
          <Button
            size="sm"
            variant="outline"
            disabled={isPending}
            onClick={() => setRevoking(true)}
          >
            Take away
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
        open={revoking}
        title="Take away free access?"
        description={`${email} loses the free ${activePlan} access right away. If they have no paid subscription, new projects and uploads stop.`}
        confirmText="Take away"
        variant="danger"
        reason={AUDIT_ACTIONS["access.revoke"].reason}
        onConfirm={revoke}
        onCancel={() => setRevoking(false)}
      />

      <Modal isOpen={giving} onClose={closeGive} className="m-4 max-w-[500px]">
        <form
          className="rounded-2xl bg-white p-6 lg:p-8 dark:bg-gray-900"
          onSubmit={(event) => {
            event.preventDefault();
            give();
          }}
        >
          <h4 className="text-xl font-semibold text-gray-800 dark:text-white/90">
            {activePlan ? "Change free access" : "Give free access"}
          </h4>
          <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
            {email} gets the plan without paying.
            {activePlan && ` It replaces the current free ${activePlan} access.`}
          </p>
          <div className="mt-6 space-y-5">
            <Select
              id="access-plan"
              label="Plan"
              options={PLANS}
              value={plan}
              onChange={(next) => setPlan(next as Plan)}
            />
            <InputField
              id="access-until"
              type="date"
              label="Until (optional — empty means no end)"
              min={today()}
              value={endsOn}
              onChange={(event) => setEndsOn(event.target.value)}
            />
            {!emailVerified && (
              <Alert
                variant="warning"
                title="Email not verified"
                message="Free access starts working once the user verifies their email."
              />
            )}
            {paysForSubscription && (
              <Alert
                variant="warning"
                title="Paid subscription"
                message="This user pays for a subscription. It keeps charging until it is cancelled."
              />
            )}
            <ReasonField
              id="access-reason"
              rule={AUDIT_ACTIONS["access.grant"].reason}
              value={reason}
              onChange={setReason}
            />
            <FormError message={formError} />
          </div>
          <div className="mt-8 flex items-center justify-end gap-3">
            <Button size="sm" variant="outline" type="button" onClick={closeGive}>
              Cancel
            </Button>
            <Button size="sm" type="submit" disabled={isPending || !plan || !reason.trim()}>
              {isPending ? "Saving..." : activePlan ? "Change access" : "Give access"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
