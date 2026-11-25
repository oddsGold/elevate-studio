import type { Metadata } from "next";
import Link from "next/link";
import type { Subscription } from "@/server/generated/prisma/client";
import { billingAvailable, getBillingAccount } from "@/server/modules/billing/account";
import {
  currentCard,
  listBillingPayments,
  type BillingCard,
  type BillingPayment,
} from "@/server/modules/billing/manage";
import { billingOwnerOf } from "@/server/modules/usage/period";
import { requireUser } from "@/server/session";
import {
  CancelSubscriptionButton,
  CardChangePending,
  CheckoutPending,
  ReceiptButton,
  ResumeSubscriptionButton,
} from "@/shared/components/shared/billing-actions";
import { LocalTime } from "@/shared/components/shared/local-time";
import {
  BILLING,
  PLAN_IDS,
  PLANS,
  yearlyPriceMicroUsd,
  type PlanId,
} from "@/shared/constants/plans";
import { formatUsd } from "@/shared/lib/format";

export const metadata: Metadata = { title: "Billing" };

const DAY_MS = 24 * 60 * 60 * 1000;
const LINK = "text-brand hover:text-brand-hover w-fit";

function lastDayOf(endsAt: Date) {
  return new Date(endsAt.getTime() - 1).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function at(date: Date) {
  return <LocalTime iso={date.toISOString()} />;
}

function money({ currency, amount }: { currency: string; amount: string }) {
  return Number(amount).toLocaleString("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
  });
}

function cardName(card: BillingCard) {
  const brand = card.brand.charAt(0).toUpperCase() + card.brand.slice(1);
  const expires =
    card.expMonth && card.expYear
      ? ` · ${card.expired ? "expired" : "expires"} ${String(card.expMonth).padStart(2, "0")}/${String(card.expYear).slice(-2)}`
      : "";
  return `${brand} •••• ${card.last4}${expires}`;
}

const PAYMENT_LABELS: Record<BillingPayment["status"], string> = {
  PAID: "Paid",
  REFUNDED: "Refunded",
  FAILED: "Failed",
  PENDING: "Pending",
};

function PaymentHistory({ payments }: { payments: BillingPayment[] | null }) {
  if (payments === null) {
    return (
      <p className="text-muted text-sm">
        Your payments can&apos;t be loaded right now. Try again later.
      </p>
    );
  }
  if (!payments.length) return null;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold">Payments</h2>
      <ul className="divide-border flex flex-col divide-y text-sm">
        {payments.map((payment) => (
          <li key={payment.id} className="flex items-start justify-between gap-4 py-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span>
                {at(payment.at)}
                {payment.trialStart && " · Free trial started"}
              </span>
              <span className="text-muted truncate">
                {PAYMENT_LABELS[payment.status]}
                {payment.card && <> · {payment.card}</>}
              </span>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-0.5 tabular-nums">
              {payment.amount && <span>{money(payment.amount)}</span>}
              {payment.charged && (
                <span className="text-muted text-xs">charged {money(payment.charged)}</span>
              )}
              {payment.receipt && <ReceiptButton paymentId={payment.id} />}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

const CARD_NOTICES: Record<string, string> = {
  saved: "Your new card is saved. Your next payments use it.",
  retried: "Your new card is saved, and we retried your last payment on it.",
};

function planOf(subscription: Subscription) {
  if (!(PLAN_IDS as readonly string[]).includes(subscription.planId)) return null;
  const plan = PLANS[subscription.planId as PlanId];
  const yearly = subscription.interval === "YEAR";
  return {
    title: `${plan.name} · ${yearly ? "Yearly" : "Monthly"}`,
    price: `${formatUsd(yearly ? yearlyPriceMicroUsd(plan) : plan.monthlyPriceMicroUsd)} per ${yearly ? "year" : "month"}`,
  };
}

function SubscriptionStatus({
  subscription,
  card,
}: {
  subscription: Subscription;
  card: BillingCard | null;
}) {
  const plan = planOf(subscription);
  const ended = subscription.status === "CANCELED" || subscription.status === "EXPIRED";

  return (
    <section className="flex flex-col gap-3">
      <p className="text-lg">{plan?.title ?? subscription.planId}</p>

      {subscription.status === "TRIALING" && (
        <p className="text-muted text-sm">
          Free trial until {at(subscription.trialEnd ?? subscription.currentPeriodEnd)}.{" "}
          {subscription.cancelAtPeriodEnd
            ? "Canceled: you won't be charged and access ends then."
            : `Then ${plan?.price}.`}
        </p>
      )}

      {subscription.status === "ACTIVE" && (
        <p className="text-muted text-sm">
          {subscription.cancelAtPeriodEnd ? (
            <>Canceled. Access until {at(subscription.currentPeriodEnd)}.</>
          ) : (
            <>
              Renews {at(subscription.currentPeriodEnd)} for {plan?.price}.
            </>
          )}
        </p>
      )}

      {subscription.status === "PAST_DUE" && (
        <p role="alert" className="text-danger-text text-sm">
          Your last payment failed.
          {subscription.pastDueSince && (
            <>
              {" "}
              Whop retries it until{" "}
              {at(
                new Date(subscription.pastDueSince.getTime() + BILLING.paymentRetryDays * DAY_MS),
              )}
              .
            </>
          )}{" "}
          Change your card to pay now. New projects and uploads are paused until the payment goes
          through.
        </p>
      )}

      {ended && (
        <p className="text-muted text-sm">
          Your subscription ended
          {subscription.endedAt && <> on {at(subscription.endedAt)}</>}.
          {subscription.filesDeleteAt && (
            <>
              {" "}
              Your files are deleted on {at(subscription.filesDeleteAt)}. Subscribe again before
              then to keep them.
            </>
          )}
        </p>
      )}

      {!ended && (
        <>
          <p className="text-sm">
            {card ? cardName(card) : "Card on file with Whop"} ·{" "}
            <Link href="/billing/card" className="text-brand hover:text-brand-hover">
              Change card
            </Link>
          </p>
          {subscription.cancelAtPeriodEnd ? (
            <ResumeSubscriptionButton />
          ) : (
            <CancelSubscriptionButton trial={subscription.status === "TRIALING"} />
          )}
        </>
      )}
      {ended && (
        <Link href="/pricing" className={LINK}>
          See plans
        </Link>
      )}
    </section>
  );
}

export default async function BillingPage({ searchParams }: PageProps<"/billing">) {
  const viewer = await requireUser();
  const [{ grant }, account, { checkout, status, card: cardResult }] = await Promise.all([
    billingOwnerOf(viewer.userId),
    getBillingAccount(viewer.userId),
    searchParams,
  ]);
  const whop = billingAvailable();
  const [card, payments] = await Promise.all([
    whop && account.subscribed
      ? currentCard(viewer.userId).catch((err: unknown) => {
          console.error("Whop card lookup failed:", err);
          return null;
        })
      : null,
    whop
      ? listBillingPayments(viewer.userId).catch((err: unknown) => {
          console.error("Whop payment list failed:", err);
          return null;
        })
      : [],
  ]);

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-16">
      <h1 className="text-3xl font-semibold">Billing</h1>

      {cardResult === "done" ? (
        <CardChangePending />
      ) : (
        typeof cardResult === "string" &&
        CARD_NOTICES[cardResult] && (
          <p role="status" className="text-muted">
            {CARD_NOTICES[cardResult]}
          </p>
        )
      )}

      {grant && (
        <section className="flex flex-col gap-1">
          <p className="text-lg">
            {grant.unlimited ? "Unlimited" : `Plan ${PLANS[grant.planId as PlanId].name}`} ·
            provided by Elevate Studio, no payment needed
          </p>
          {grant.endsAt && <p className="text-muted text-sm">Until {lastDayOf(grant.endsAt)}</p>}
        </section>
      )}

      {account.subscription && !(checkout === "done" && !account.subscribed) ? (
        <SubscriptionStatus subscription={account.subscription} card={card} />
      ) : checkout === "done" && (status === "failed" || status === "canceled") ? (
        <section className="flex flex-col gap-3">
          <p role="alert" className="text-danger-text">
            The payment didn&apos;t go through. Nothing was charged.
          </p>
          <Link href="/pricing" className={LINK}>
            Try again
          </Link>
        </section>
      ) : account.trialRefused ? (
        <section className="flex flex-col gap-3">
          <p role="alert" className="text-danger-text">
            The free trial was already used with this card or Whop account, so this trial was
            canceled. Nothing was charged.
          </p>
          <p className="text-muted text-sm">Choose a plan to subscribe. It starts right away.</p>
          <Link href="/pricing" className={LINK}>
            See plans
          </Link>
        </section>
      ) : checkout === "done" ? (
        <CheckoutPending />
      ) : (
        !grant && (
          <section className="flex flex-col gap-3">
            <p>You don&apos;t have a subscription yet.</p>
            <Link href="/pricing" className={LINK}>
              See plans
            </Link>
          </section>
        )
      )}

      <PaymentHistory payments={payments} />
    </main>
  );
}
