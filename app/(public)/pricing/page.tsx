import type { Metadata } from "next";
import { billingAvailable, getBillingAccount } from "@/server/modules/billing/account";
import { getSession } from "@/server/session";
import { PricingPlans } from "@/shared/components/shared/pricing-plans";
import { BILLING } from "@/shared/constants/plans";

export const metadata: Metadata = { title: "Pricing" };

const QUESTIONS = [
  {
    question: "What happens when the free trial ends?",
    answer:
      "Your card is charged for the plan you picked, and the plan renews every month or year. Cancel before the trial ends and you pay nothing. Each account gets one free trial.",
  },
  {
    question: "How do I cancel?",
    answer:
      "Open Billing and choose Manage payment. You keep your plan until the end of the period you paid for. Payments are not refunded.",
  },
  {
    question: "What if I use up the week?",
    answer:
      "AI, media processing, new projects and uploads pause until your week resets. The editor and export keep working.",
  },
  {
    question: "Who handles the payment?",
    answer:
      "Whop, our payment provider. Your card details go to Whop, not to us. Tax is worked out at checkout from your address.",
  },
];

export default async function PricingPage({ searchParams }: PageProps<"/pricing">) {
  const [viewer, { start }] = await Promise.all([getSession(), searchParams]);
  const account = viewer && !viewer.serviceAccount ? await getBillingAccount(viewer.userId) : null;
  const subscription = account?.subscribed ? account.subscription : null;

  const trialAvailable = account?.trialAvailable ?? true;

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-12 px-6 py-16 sm:py-24">
      <header className="flex max-w-2xl flex-col gap-4">
        {start && account && !account.subscription && (
          <p className="text-clip-accent">Choose a plan to start using ElevateStudio.</p>
        )}
        <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
          Choose how much you edit each week
        </h1>
        <p className="text-muted text-lg text-pretty">
          {trialAvailable
            ? `Every plan starts with ${BILLING.trialDays} free days. You add a card today and pay nothing until the trial ends.`
            : "Your free trial has been used, so the plan starts right away."}
        </p>
      </header>

      <PricingPlans
        available={billingAvailable()}
        signedIn={Boolean(account)}
        trialAvailable={trialAvailable}
        current={
          subscription ? { planId: subscription.planId, interval: subscription.interval } : null
        }
      />

      <section className="grid gap-10 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <div className="flex flex-col gap-3">
          <h2 className="font-strong text-lg">Every plan has the whole studio</h2>
          <p className="text-muted text-pretty">
            The full editor, AI tools, cloud proxies, thumbnails and waveforms, and export in your
            browser. Plans differ only in how much work fits in a week and how much storage you get.
            Prices are in USD, tax is added at checkout.
          </p>
        </div>
        <div className="border-border divide-border divide-y border-y">
          {QUESTIONS.map((item) => (
            <details key={item.question} className="group py-4">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 [&::-webkit-details-marker]:hidden">
                <span>{item.question}</span>
                <span
                  aria-hidden
                  className="text-subtle transition-transform group-open:rotate-45 motion-reduce:transition-none"
                >
                  +
                </span>
              </summary>
              <p className="text-muted mt-3 max-w-prose text-pretty">{item.answer}</p>
            </details>
          ))}
        </div>
      </section>
    </main>
  );
}
