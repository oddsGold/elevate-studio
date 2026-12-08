"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import {
  cancelSubscriptionAction,
  finishCardChangeAction,
  payFailedPaymentAction,
  receiptUrlAction,
  resumeSubscriptionAction,
} from "@/app/actions/billing";
import { formatReason } from "@/shared/lib/format";
import { ConfirmDialog } from "./confirm-dialog";
import { WhopCheckout } from "./whop-checkout";

const REFRESH_MS = 3000;
const REFRESH_FOR_MS = 60_000;
const BUTTON =
  "bg-raised hover:bg-raised-hover text-ui-lg rounded-ui h-9 w-fit px-4 disabled:opacity-60";

function ErrorText({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="text-danger-text text-sm">
      {error}
    </p>
  );
}

export function CancelSubscriptionButton({ trial }: { trial: boolean }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function cancel() {
    setError(null);
    startTransition(async () => {
      const result = await cancelSubscriptionAction();
      setConfirming(false);
      if (!result.ok) return setError(result.error);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <button type="button" onClick={() => setConfirming(true)} className={BUTTON}>
        Cancel subscription
      </button>
      <ErrorText error={error} />
      {confirming && (
        <ConfirmDialog
          title="Cancel subscription?"
          message={
            trial
              ? "Your free trial continues until it ends, and you won't be charged. You can resume before then."
              : "You keep access until the end of the paid period, and nothing more is charged. You can resume before then."
          }
          confirmLabel={pending ? "Canceling…" : "Cancel subscription"}
          cancelLabel="Keep subscription"
          pending={pending}
          onConfirm={cancel}
          onCancel={() => setConfirming(false)}
        />
      )}
    </div>
  );
}

export function ResumeSubscriptionButton() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function resume() {
    setError(null);
    startTransition(async () => {
      const result = await resumeSubscriptionAction();
      if (!result.ok) return setError(result.error);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <button type="button" onClick={resume} disabled={pending} className={BUTTON}>
        {pending ? "Resuming…" : "Resume subscription"}
      </button>
      <ErrorText error={error} />
    </div>
  );
}

export function PayFailedPaymentButton() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function pay() {
    setError(null);
    startTransition(async () => {
      const result = await payFailedPaymentAction();
      if (!result.ok) return setError(result.error);
      if (result.data.status === "failed") {
        return setError(
          `The payment didn't go through: ${formatReason(result.data.message)}. Change your card to pay with another one.`,
        );
      }
      router.push(`/billing?payment=${result.data.status}`);
    });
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

export function ReceiptButton({ paymentId }: { paymentId: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function download() {
    setError(null);
    startTransition(async () => {
      const result = await receiptUrlAction(paymentId);
      if (!result.ok) return setError(result.error);
      window.location.assign(result.data);
    });
  }

  return (
    <span className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={download}
        disabled={pending}
        className="text-brand hover:text-brand-hover disabled:opacity-60"
      >
        {pending ? "Preparing…" : "Receipt"}
      </button>
      <ErrorText error={error} />
    </span>
  );
}

type CardForm = {
  checkoutId: string;
  environment: "sandbox" | "production";
  returnUrl: string;
  email: string;
};

function cardResultUrl(result: { status: "saved"; retried: boolean } | { status: "pending" }) {
  if (result.status === "pending") return "/billing?card=done";
  return `/billing?card=${result.retried ? "retried" : "saved"}`;
}

export function CardChangeForm(props: CardForm) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(setupIntentId: string) {
    setSaving(true);
    const result = await finishCardChangeAction(setupIntentId);
    if (!result.ok) {
      setSaving(false);
      return setError(result.error);
    }
    router.push(cardResultUrl(result.data));
  }

  if (saving) {
    return (
      <p role="status" className="text-muted py-10">
        Saving your card…
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <ErrorText error={error} />
      <WhopCheckout {...props} onSetup={save} />
    </div>
  );
}

export function CardChangePending() {
  const router = useRouter();
  const [state, setState] = useState<"saving" | "late" | "failed">("saving");

  useEffect(() => {
    let stopped = false;
    const started = Date.now();
    async function poll() {
      const result = await finishCardChangeAction(null);
      if (stopped) return;
      if (!result.ok) return setState("failed");
      if (result.data.status === "saved") return router.replace(cardResultUrl(result.data));
      if (Date.now() - started > REFRESH_FOR_MS) return setState("late");
      setTimeout(poll, REFRESH_MS);
    }
    void poll();
    return () => {
      stopped = true;
    };
  }, [router]);

  if (state === "failed") {
    return (
      <p role="alert" className="text-danger-text">
        The card was not saved. Nothing changed.
      </p>
    );
  }
  return (
    <p role="status" className="text-muted">
      {state === "saving"
        ? "Saving your card with Whop. This page updates by itself."
        : "Your card is still being confirmed. Refresh this page in a minute."}
    </p>
  );
}

export function CheckoutPending() {
  const router = useRouter();
  const [waiting, setWaiting] = useState(true);

  useEffect(() => {
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    const stop = setTimeout(() => {
      clearInterval(timer);
      setWaiting(false);
    }, REFRESH_FOR_MS);
    return () => {
      clearInterval(timer);
      clearTimeout(stop);
    };
  }, [router]);

  return (
    <p role="status" className="text-muted">
      {waiting
        ? "Confirming your payment with Whop. This page updates by itself."
        : "Your payment is still being confirmed. Refresh this page in a minute."}
    </p>
  );
}
