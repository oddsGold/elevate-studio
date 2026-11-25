"use client";

import { loadWhop, type Appearance } from "@whop/elements";
import { Checkout, CheckoutElement, WhopElements } from "@whop/elements-react";
import { useState, useSyncExternalStore } from "react";

type Props = {
  checkoutId: string;
  environment: "sandbox" | "production";
  returnUrl: string;
  email: string;
  onSetup?: (setupIntentId: string) => void;
};

const APPEARANCE: Appearance = {
  theme: { appearance: "dark", accentColor: "blue", grayColor: "gray" },
};

function subscribe() {
  return () => {};
}

function Loading() {
  return (
    <p role="status" className="text-muted py-10">
      Loading the payment form…
    </p>
  );
}

export function WhopCheckout({ checkoutId, environment, returnUrl, email, onSetup }: Props) {
  const elements = useSyncExternalStore(subscribe, loadWhop, () => null);
  const [error, setError] = useState<string | null>(null);

  if (error) {
    return (
      <p role="alert" className="text-danger-text">
        {error}
      </p>
    );
  }

  return (
    <WhopElements
      elements={elements}
      environment={environment}
      appearance={APPEARANCE}
      skipPixel
      onLoadError={() => setError("The payment form could not load. Reload the page to try again.")}
    >
      <Checkout
        checkoutConfiguration={checkoutId}
        returnUrl={returnUrl}
        onComplete={(completion) =>
          completion.result === "setup" && onSetup
            ? onSetup(completion.setupIntentId)
            : window.location.assign(returnUrl)
        }
        fallback={<Loading />}
      >
        <CheckoutElement buyerEmail={email} onError={(event) => setError(event.message)} />
      </Checkout>
    </WhopElements>
  );
}
