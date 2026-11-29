"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import {
  cancelPlanChangeAction,
  changePlanNowAction,
  finishPlanChangeAction,
  payDueChangeAction,
  schedulePlanChangeAction,
} from "@/app/actions/billing";
import type { ActionResult } from "@/app/actions/run";
import { formatReason } from "@/shared/lib/format";
import { ConfirmDialog } from "./confirm-dialog";
import { LocalTime } from "./local-time";

const REFRESH_MS = 3000;
const REFRESH_FOR_MS = 60_000;
const BUTTON =
  "bg-raised hover:bg-raised-hover text-ui-lg rounded-ui h-9 w-fit px-4 disabled:opacity-60";

type ChangeResult =
  | { status: "changed" }
  | { status: "pending" }
  | { status: "action"; url: string }
  | { status: "failed"; message: string };

function ErrorText({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="text-danger-text text-sm">
      {error}
    </p>
  );
}

function useChangeResult() {
  const router = useRouter();
  return (result: ActionResult<ChangeResult>): string | null => {
    if (!result.ok) return result.error;
    const change = result.data;
    if (change.status === "failed") {
      return `The payment didn't go through: ${formatReason(change.message)}. Your plan didn't change.`;
    }
    if (change.status === "action") window.location.assign(change.url);
    else router.push(`/billing?change=${change.status === "changed" ? "saved" : "done"}`);
    return null;
  };
}

export type PlanChangeOffer = {
  planId: string;
  interval: "MONTH" | "YEAR";
  title: string;
  price: string;
  amount: string;
};

export type CurrentPlan = {
  title: string;
  trial: boolean;
  trialEnd: string | null;
  periodEnd: string;
};

export function PlanChangeButton({
  offer,
  current,
  label,
  className,
}: {
  offer: PlanChangeOffer;
  current: CurrentPlan;
  label: string;
  className: string;
}) {
  const router = useRouter();
  const handle = useChangeResult();
  const [open, setOpen] = useState(false);
  const [when, setWhen] = useState<"now" | "later">("now");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function confirm() {
    setError(null);
    startTransition(async () => {
      if (when === "later") {
        const result = await schedulePlanChangeAction(offer.planId, offer.interval);
        if (!result.ok) return setError(result.error);
        router.push("/billing");
        return;
      }
      setError(handle(await changePlanNowAction(offer.planId, offer.interval)));
    });
  }

  const options = current.trial
    ? null
    : ([
        {
          id: "now",
          label: "Now",
          text: (
            <>
              Pay {offer.amount} today, plus tax. Your {current.title} plan ends now, and the unused
              time is not refunded.
            </>
          ),
        },
        {
          id: "later",
          label: (
            <>
              From <LocalTime iso={current.periodEnd} />
            </>
          ),
          text: (
            <>
              Keep {current.title} until then, and pay {offer.price} for {offer.title} when it ends.
            </>
          ),
        },
      ] as const);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        {label}
      </button>
      {open && (
        <ConfirmDialog
          title={`Switch to ${offer.title}?`}
          message={
            current.trial && current.trialEnd ? (
              <>
                Your free trial goes on until <LocalTime iso={current.trialEnd} />, and nothing is
                charged now. Then {offer.price}.
              </>
            ) : (
              "Choose when the new plan starts."
            )
          }
          confirmLabel={pending ? "Switching…" : "Switch"}
          cancelLabel="Keep current plan"
          tone="brand"
          pending={pending}
          onConfirm={confirm}
          onCancel={() => {
            if (!pending) setOpen(false);
          }}
        >
          {options && (
            <fieldset className="flex flex-col gap-2">
              <legend className="sr-only">When the new plan starts</legend>
              {options.map((option) => (
                <label
                  key={option.id}
                  className={`rounded-ui flex cursor-pointer gap-2 border p-2 ${when === option.id ? "border-brand" : "border-border-strong"}`}
                >
                  <input
                    type="radio"
                    name="when"
                    value={option.id}
                    checked={when === option.id}
                    onChange={() => setWhen(option.id)}
                    className="accent-brand mt-0.5"
                  />
                  <span className="flex flex-col gap-0.5">
                    <span className="font-strong">{option.label}</span>
                    <span className="text-muted text-pretty">{option.text}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          <ErrorText error={error} />
        </ConfirmDialog>
      )}
    </>
  );
}

export function CancelPlanChangeButton({ keepTitle }: { keepTitle: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function cancel() {
    setError(null);
    startTransition(async () => {
      const result = await cancelPlanChangeAction();
      if (!result.ok) return setError(result.error);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <button type="button" onClick={cancel} disabled={pending} className={BUTTON}>
        {pending ? "Canceling the change…" : `Keep ${keepTitle}`}
      </button>
      <ErrorText error={error} />
    </div>
  );
}

export function PayDueChangeButton() {
  const handle = useChangeResult();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function pay() {
    setError(null);
    startTransition(async () => setError(handle(await payDueChangeAction())));
  }

  return (
    <div className="flex flex-col gap-2">
      <button type="button" onClick={pay} disabled={pending} className={BUTTON}>
        {pending ? "Paying…" : "Pay now"}
      </button>
      <ErrorText error={error} />
    </div>
  );
}

export function PlanChangePending() {
  const router = useRouter();
  const [state, setState] = useState<"waiting" | "late" | { failed: string }>("waiting");

  useEffect(() => {
    let stopped = false;
    const started = Date.now();
    async function poll() {
      const result = await finishPlanChangeAction();
      if (stopped) return;
      if (!result.ok) return setState({ failed: result.error });
      const change = result.data;
      if (change.status === "changed") return router.replace("/billing?change=saved");
      if (change.status === "failed") return setState({ failed: change.message });
      if (change.status === "action") return window.location.assign(change.url);
      if (Date.now() - started > REFRESH_FOR_MS) return setState("late");
      setTimeout(poll, REFRESH_MS);
    }
    void poll();
    return () => {
      stopped = true;
    };
  }, [router]);

  if (typeof state === "object") {
    return (
      <p role="alert" className="text-danger-text">
        The payment didn&apos;t go through: {formatReason(state.failed)}. Your plan didn&apos;t
        change.
      </p>
    );
  }
  return (
    <p role="status" className="text-muted">
      {state === "waiting"
        ? "Confirming your payment with Whop. This page updates by itself."
        : "Your payment is still being confirmed. Refresh this page in a minute."}
    </p>
  );
}
