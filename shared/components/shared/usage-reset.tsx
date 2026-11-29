"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import {
  activateUsageResetAction,
  buyUsageResetAction,
  finishUsageResetAction,
} from "@/app/actions/billing";
import { formatReason } from "@/shared/lib/format";
import { ConfirmDialog } from "./confirm-dialog";
import { LocalTime } from "./local-time";

const REFRESH_MS = 3000;
const REFRESH_FOR_MS = 60_000;

const BUTTON = "text-ui-lg rounded-ui h-9 w-fit shrink-0 px-4 disabled:opacity-50";
const PRIMARY = "bg-brand hover:bg-brand-hover text-white";
const SECONDARY = "bg-raised hover:bg-raised-hover";

function ErrorLine({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="text-danger-text text-sm">
      {error}
    </p>
  );
}

function ResetReadyDialog({ resetId, onLater }: { resetId: string; onLater: () => void }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function activateNow() {
    setError(null);
    startTransition(async () => {
      const result = await activateUsageResetAction(resetId);
      if (!result.ok) return setError(result.error);
      router.push("/usage?reset=saved");
    });
  }

  return (
    <ConfirmDialog
      title="Your reset is ready"
      message="Use it now to bring this week's usage back to 0%, or keep it for later."
      confirmLabel={pending ? "Resetting…" : "Use it now"}
      cancelLabel="Later"
      tone="brand"
      pending={pending}
      onConfirm={activateNow}
      onCancel={() => {
        if (!pending) onLater();
      }}
    >
      <ErrorLine error={error} />
    </ConfirmDialog>
  );
}

type BuyProps = {
  price: string;
  primary: boolean;
  full: boolean;
  paused: boolean;
  validDays: number;
  maxUnused: number;
};

export function UsageResetBuyButton({
  price,
  primary,
  full,
  paused,
  validDays,
  maxUnused,
}: BuyProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [bought, setBought] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function close() {
    if (pending) return;
    setOpen(false);
  }

  function later() {
    setOpen(false);
    router.push("/usage?reset=bought");
  }

  function buy() {
    setError(null);
    startTransition(async () => {
      const result = await buyUsageResetAction();
      if (!result.ok) return setError(result.error);
      const reset = result.data;
      if (reset.status === "failed") {
        return setError(
          `The payment didn't go through: ${formatReason(reset.message)}. Nothing was charged.`,
        );
      }
      if (reset.status === "action") return window.location.assign(reset.url);
      if (reset.status === "bought" && paused) return setBought(reset.resetId);
      setOpen(false);
      router.push(`/usage?reset=${reset.status === "bought" ? "bought" : "done"}`);
    });
  }

  return (
    <>
      <button
        type="button"
        disabled={full}
        onClick={() => setOpen(true)}
        className={`${BUTTON} ${primary ? PRIMARY : SECONDARY}`}
      >
        Buy a reset · {price}
      </button>
      {open &&
        (bought ? (
          <ResetReadyDialog resetId={bought} onLater={later} />
        ) : (
          <ConfirmDialog
            title="Buy a usage reset?"
            message={`Pay ${price} today, plus tax. Use the reset any time in the next ${validDays} days to bring this week's usage back to 0%. You can keep up to ${maxUnused} unused resets.`}
            confirmLabel={pending ? "Paying…" : `Pay ${price}`}
            cancelLabel="Not now"
            tone="brand"
            pending={pending}
            onConfirm={buy}
            onCancel={close}
          >
            <ErrorLine error={error} />
          </ConfirmDialog>
        ))}
    </>
  );
}

type UseProps = {
  resetId: string;
  planName: string;
  expiresAt: string;
  weekEndsAt: string;
  usable: boolean;
  primary: boolean;
  lowUse: string | null;
};

export function StoredUsageReset({
  resetId,
  planName,
  expiresAt,
  weekEndsAt,
  usable,
  primary,
  lowUse,
}: UseProps) {
  const router = useRouter();
  const [step, setStep] = useState<"closed" | "confirm" | "again">("closed");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function close() {
    if (!pending) setStep("closed");
  }

  function activate() {
    setError(null);
    startTransition(async () => {
      const result = await activateUsageResetAction(resetId);
      if (!result.ok) return setError(result.error);
      setStep("closed");
      router.push("/usage?reset=saved");
    });
  }

  return (
    <li className="flex items-center gap-4 px-4 py-3">
      <span className="min-w-0 flex-1">
        {planName} reset
        <span className="text-muted">
          {" "}
          · {usable ? "use by" : `for ${planName} only, expires`} <LocalTime iso={expiresAt} />
        </span>
      </span>
      <button
        type="button"
        disabled={!usable}
        onClick={() => setStep("confirm")}
        className={`${BUTTON} ${primary ? PRIMARY : SECONDARY}`}
      >
        Use reset
      </button>
      {step === "confirm" && (
        <ConfirmDialog
          title="Reset this week's usage?"
          message={
            <>
              This week&apos;s usage goes back to 0%. The week still ends on{" "}
              <LocalTime iso={weekEndsAt} />.
            </>
          }
          confirmLabel={pending ? "Resetting…" : "Reset now"}
          cancelLabel="Not now"
          tone="brand"
          pending={pending}
          onConfirm={() => (lowUse ? setStep("again") : activate())}
          onCancel={close}
        >
          <ErrorLine error={error} />
        </ConfirmDialog>
      )}
      {step === "again" && (
        <ConfirmDialog
          title={`You've used only ${lowUse} this week`}
          message="Most of this week's limit is still left. The reset can't be used again after this. Reset anyway?"
          confirmLabel={pending ? "Resetting…" : "Reset anyway"}
          cancelLabel="Keep the reset"
          tone="brand"
          pending={pending}
          onConfirm={activate}
          onCancel={close}
        >
          <ErrorLine error={error} />
        </ConfirmDialog>
      )}
    </li>
  );
}

export function UsageResetPending({ paused }: { paused: boolean }) {
  const router = useRouter();
  const [state, setState] = useState<"waiting" | "late" | { failed: string } | { ready: string }>(
    "waiting",
  );

  useEffect(() => {
    let stopped = false;
    const started = Date.now();
    async function poll() {
      const result = await finishUsageResetAction();
      if (stopped) return;
      if (!result.ok) return setState({ failed: result.error });
      const reset = result.data;
      if (reset.status === "bought") {
        return paused ? setState({ ready: reset.resetId }) : router.replace("/usage?reset=bought");
      }
      if (reset.status === "failed") return setState({ failed: reset.message });
      if (reset.status === "action") return window.location.assign(reset.url);
      if (Date.now() - started > REFRESH_FOR_MS) return setState("late");
      setTimeout(poll, REFRESH_MS);
    }
    void poll();
    return () => {
      stopped = true;
    };
  }, [router, paused]);

  if (typeof state === "object" && "ready" in state) {
    return (
      <ResetReadyDialog
        resetId={state.ready}
        onLater={() => router.replace("/usage?reset=bought")}
      />
    );
  }
  if (typeof state === "object") {
    return (
      <p role="alert" className="text-danger-text">
        The payment didn&apos;t go through: {formatReason(state.failed)}. Nothing was charged.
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
