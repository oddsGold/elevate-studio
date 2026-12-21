import type { Metadata } from "next";
import Link from "next/link";
import type { Subscription } from "@/server/generated/prisma/client";
import { billingAvailable, getBillingAccount } from "@/server/modules/billing/account";
import { userFilesDeletion } from "@/server/modules/retention";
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
  PayFailedPaymentButton,
  ReceiptButton,
  ResumeSubscriptionButton,
} from "@/shared/components/shared/billing-actions";
import { LocalTime } from "@/shared/components/shared/local-time";
import {
  CancelPlanChangeButton,
  PayDueChangeButton,
  PlanChangePending,
} from "@/shared/components/shared/plan-change-actions";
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

const CHANGE_NOTICES: Record<string, string> = {
  saved: "Your plan is changed.",
};

const PAYMENT_NOTICES: Record<string, string> = {
  paid: "Your payment went through. Thank you!",
};

const CARD_NOTICES: Record<string, string> = {
  saved: "Your new card is saved. Your next payments use it.",
  retried: "Your new card is saved, and we retried your last payment on it.",
};

function offerOf(planId: string | null, interval: Subscription["interval"] | null) {
  if (!planId || !interval || !(PLAN_IDS as readonly string[]).includes(planId)) return null;
  const plan = PLANS[planId as PlanId];
  const yearly = interval === "YEAR";
  return {
    name: plan.name,
    title: `${plan.name} · ${yearly ? "Yearly" : "Monthly"}`,
    price: `${formatUsd(yearly ? yearlyPriceMicroUsd(plan) : plan.monthlyPriceMicroUsd)} per ${yearly ? "year" : "month"}`,
  };
}

function planOf(subscription: Subscription) {
  return offerOf(subscription.planId, subscription.interval);
}

function retriesUntil(since: Date) {
  return at(new Date(since.getTime() + BILLING.paymentRetryDays * DAY_MS));
}

function PlanChangeStatus({ subscription }: { subscription: Subscription }) {
  const plan = planOf(subscription);
  const next = offerOf(subscription.pendingPlanId, subscription.pendingInterval);
  const from = subscription.pendingFrom ?? subscription.currentPeriodEnd;
  const started = from <= new Date();

  if (subscription.status === "PAST_DUE") {
    return (
      <>
        <p role="alert" className="text-danger-text text-sm">
          The payment for {next?.title} didn&apos;t go through.
          {subscription.pastDueSince && (
            <> We retry it every day until {retriesUntil(subscription.pastDueSince)}.</>
          )}{" "}
          Pay now or change your card. New projects and uploads are paused until the payment goes
          through.
        </p>
        <PayDueChangeButton />
      </>
    );
  }

  if (started) {
    return (
      <p className="text-muted text-sm">
        Switching to {next?.title} ({next?.price}). We&apos;re charging your card now.
      </p>
    );
  }

  return (
    <>
      <p className="text-muted text-sm">
        {plan?.title} until {at(from)}, then {next?.title} for {next?.price}.
      </p>
      <CancelPlanChangeButton keepTitle={plan?.name ?? subscription.planId} />
    </>
  );
}

function SubscriptionStatus({
  subscription,
  card,
  retryable,
  filesDeleteAt,
}: {
  subscription: Subscription;
  card: BillingCard | null;
  retryable: boolean;
  filesDeleteAt: Date | null;
}) {
  const plan = planOf(subscription);
  const ended = subscription.status === "CANCELED" || subscription.status === "EXPIRED";
  const changeStarted = Boolean(subscription.pendingFrom && subscription.pendingFrom <= new Date());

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

      {subscription.pendingPlanId && <PlanChangeStatus subscription={subscription} />}

      {subscription.status === "ACTIVE" && !subscription.pendingPlanId && (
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

      {subscription.status === "PAST_DUE" && !subscription.pendingPlanId && (
        <p role="alert" className="text-danger-text text-sm">
          Your last payment failed.
          {subscription.pastDueSince && (
            <> Whop retries it until {retriesUntil(subscription.pastDueSince)}.</>
          )}{" "}
          {retryable
            ? "Pay now with the same card, or change your card."
            : "Change your card to pay now."}{" "}
          New projects and uploads are paused until the payment goes through.
        </p>
      )}

      {subscription.status === "PAST_DUE" && !subscription.pendingPlanId && retryable && (
        <PayFailedPaymentButton />
      )}

      {ended && (
        <p className="text-muted text-sm">
          Your subscription ended
          {subscription.endedAt && <> on {at(subscription.endedAt)}</>}.
          {filesDeleteAt && (
            <>
              {" "}
              Your files are deleted on {at(filesDeleteAt)}. Subscribe again before then to keep
              them.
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
          {subscription.status !== "PAST_DUE" && !changeStarted && (
            <Link href="/pricing" className={LINK}>
              Change plan
            </Link>
          )}
          {subscription.cancelAtPeriodEnd && !subscription.pendingPlanId ? (
            <ResumeSubscriptionButton />
          ) : (
            !changeStarted && (
              <CancelSubscriptionButton trial={subscription.status === "TRIALING"} />
            )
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
  const [
    { grant },
    account,
    filesDeletion,
    { checkout, status, card: cardResult, change, payment },
  ] = await Promise.all([
    billingOwnerOf(viewer.userId),
    getBillingAccount(viewer.userId),
    userFilesDeletion(viewer.userId),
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
  const retryable = payments?.some((item) => item.retryable) ?? false;
  const paymentNotice =
    payment === "pending" && account.subscription?.status !== "PAST_DUE" ? "paid" : payment;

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

      {change === "done" ? (
        <PlanChangePending />
      ) : (
        typeof change === "string" &&
        CHANGE_NOTICES[change] && (
          <p role="status" className="text-muted">
            {CHANGE_NOTICES[change]}
          </p>
        )
      )}

      {paymentNotice === "pending" ? (
        <CheckoutPending />
      ) : (
        typeof paymentNotice === "string" &&
        PAYMENT_NOTICES[paymentNotice] && (
          <p role="status" className="text-muted">
            {PAYMENT_NOTICES[paymentNotice]}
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
        <SubscriptionStatus
          subscription={account.subscription}
          card={card}
          retryable={retryable}
          filesDeleteAt={filesDeletion?.at ?? null}
        />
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
            {filesDeletion ? (
              <p>
                Your free access ended. Your files are deleted on {at(filesDeletion.at)}. Subscribe
                before then to keep them.
              </p>
            ) : (
              <p>You don&apos;t have a subscription yet.</p>
            )}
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
