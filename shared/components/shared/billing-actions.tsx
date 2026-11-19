"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { manageBillingAction } from "@/app/actions/billing";

const REFRESH_MS = 3000;
const REFRESH_FOR_MS = 60_000;

export function ManagePaymentButton() {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function open() {
    setError(null);
    startTransition(async () => {
      const result = await manageBillingAction();
      if (!result.ok) return setError(result.error);
      window.location.assign(result.data);
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={open}
        disabled={pending}
        className="bg-raised hover:bg-raised-hover text-ui-lg rounded-ui h-9 w-fit px-4 disabled:opacity-60"
      >
        {pending ? "Opening…" : "Manage payment"}
      </button>
      {error && (
        <p role="alert" className="text-danger-text text-sm">
          {error}
        </p>
      )}
    </div>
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
