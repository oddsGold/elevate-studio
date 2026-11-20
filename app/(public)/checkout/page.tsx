import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  billingAvailable,
  getBillingAccount,
  startCheckout,
} from "@/server/modules/billing/account";
import { BILLING_INTERVALS } from "@/server/modules/billing/catalog";
import { getSession } from "@/server/session";
import { WhopCheckout } from "@/shared/components/shared/whop-checkout";
import { BILLING, PLAN_IDS, PLANS, yearlyPriceMicroUsd } from "@/shared/constants/plans";
import { checkoutUrl } from "@/shared/lib/checkout-url";
import { formatStorage, formatUsd } from "@/shared/lib/format";

export const metadata: Metadata = { title: "Checkout" };

const Offer = z.object({ plan: z.enum(PLAN_IDS), interval: z.enum(BILLING_INTERVALS) });

export default async function CheckoutPage({ searchParams }: PageProps<"/checkout">) {
  const parsed = Offer.safeParse(await searchParams);
  if (!parsed.success) redirect("/pricing");
  const { plan: planId, interval } = parsed.data;

  const viewer = await getSession();
  if (!viewer) {
    redirect(`/signup?callbackUrl=${encodeURIComponent(checkoutUrl(planId, interval))}`);
  }
  if (viewer.serviceAccount) redirect("/");
  if (!billingAvailable()) redirect("/pricing");
  if ((await getBillingAccount(viewer.userId)).subscribed) redirect("/billing");

  const checkout = await startCheckout(viewer.userId, { planId, interval });
  const plan = PLANS[planId];
  const yearly = interval === "YEAR";
  const price = `${formatUsd(yearly ? yearlyPriceMicroUsd(plan) : plan.monthlyPriceMicroUsd)} per ${yearly ? "year" : "month"}`;

  return (
    <main className="mx-auto grid max-w-5xl gap-10 px-6 py-16 sm:py-24 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
      <section className="flex flex-col gap-4">
        <h1 className="text-3xl font-semibold tracking-tight">
          {plan.name} · {yearly ? "Yearly" : "Monthly"}
        </h1>
        <p className="text-lg tabular-nums">
          {checkout.trial ? `${BILLING.trialDays} days free, then ${price}` : price}
        </p>
        <ul className="text-muted flex flex-col gap-1">
          <li>{formatStorage(plan.storageBytes)} storage</li>
          <li>
            {checkout.trial
              ? "Nothing is charged today. Cancel before the trial ends and you pay nothing."
              : "Your plan starts right after the payment."}
          </li>
          <li>Tax is added from your billing address.</li>
        </ul>
        <Link href="/pricing" className="text-brand hover:text-brand-hover w-fit">
          Change plan
        </Link>
      </section>

      <section aria-label="Payment">
        <WhopCheckout
          checkoutId={checkout.checkoutId}
          environment={checkout.environment}
          returnUrl={checkout.returnUrl}
          email={viewer.email}
        />
      </section>
    </main>
  );
}
