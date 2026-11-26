"use client";

import Link from "next/link";
import { useState } from "react";
import {
  BILLING,
  PLAN_IDS,
  PLANS,
  weeklyBudgetMicroUsd,
  yearlyPriceMicroUsd,
  type PlanId,
} from "@/shared/constants/plans";
import { checkoutUrl } from "@/shared/lib/checkout-url";
import { formatStorage, formatUsd } from "@/shared/lib/format";
import { LocalTime } from "./local-time";
import { PlanChangeButton } from "./plan-change-actions";

type Interval = "MONTH" | "YEAR";

export type CurrentSubscription = {
  planId: string;
  interval: Interval;
  title: string;
  trial: boolean;
  trialEnd: string | null;
  periodEnd: string;
  canChange: boolean;
  pending: { planId: string; interval: Interval; from: string } | null;
};

type Props = {
  available: boolean;
  signedIn: boolean;
  trialAvailable: boolean;
  current: CurrentSubscription | null;
};

function offerTitle(planId: PlanId, interval: Interval) {
  return `${PLANS[planId].name} · ${interval === "YEAR" ? "Yearly" : "Monthly"}`;
}

function offerAmount(planId: PlanId, interval: Interval) {
  const plan = PLANS[planId];
  return formatUsd(interval === "YEAR" ? yearlyPriceMicroUsd(plan) : plan.monthlyPriceMicroUsd);
}

const BUTTON =
  "bg-brand hover:bg-brand-hover font-strong text-ui-lg rounded-ui flex h-9 w-full items-center justify-center px-4 whitespace-nowrap text-white disabled:opacity-60 sm:w-44";
const QUIET_BUTTON =
  "bg-raised hover:bg-raised-hover text-ui-lg rounded-ui flex h-9 w-full items-center justify-center px-4 whitespace-nowrap disabled:opacity-60 sm:w-44";
const ROW = "grid gap-x-8 gap-y-3 sm:grid-cols-[9.5rem_minmax(0,1fr)_4.5rem_11rem] sm:items-center";

const BUDGETS = PLAN_IDS.map((id) => weeklyBudgetMicroUsd(PLANS[id]));
const LARGEST_BUDGET = Math.max(...BUDGETS);
const SMALLEST_BUDGET = Math.min(...BUDGETS);

function PeriodSwitch({
  value,
  onChange,
}: {
  value: Interval;
  onChange: (next: Interval) => void;
}) {
  const options: { id: Interval; label: string; note?: string }[] = [
    { id: "MONTH", label: "Monthly" },
    {
      id: "YEAR",
      label: "Yearly",
      note: `${12 - BILLING.monthsPerYearPrice} months free`,
    },
  ];
  return (
    <div
      role="radiogroup"
      aria-label="Billing period"
      className="bg-raised rounded-ui flex w-fit p-1"
    >
      {options.map((option) => {
        const checked = value === option.id;
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={checked}
            onClick={() => onChange(option.id)}
            className={`text-ui-lg rounded-ui flex h-8 items-center gap-2 px-4 ${checked ? "bg-background font-strong" : "text-muted hover:text-foreground"}`}
          >
            {option.label}
            {option.note && <span className="text-clip-accent font-normal">{option.note}</span>}
          </button>
        );
      })}
    </div>
  );
}

function WorkClip({ planId }: { planId: PlanId }) {
  const budget = weeklyBudgetMicroUsd(PLANS[planId]);
  const multiple = Math.round(budget / SMALLEST_BUDGET);
  return (
    <div className="bg-panel relative h-10 rounded-[4px] p-1">
      <div
        className="bg-clip border-clip-accent relative h-full origin-left rounded-[3px] border-t-2 motion-safe:animate-[clip-render_700ms_cubic-bezier(0.2,0.7,0.2,1)_both]"
        style={{ width: `${(budget / LARGEST_BUDGET) * 100}%` }}
      >
        <span className="text-clip-accent text-ui-lg font-strong absolute top-1/2 left-2.5 -translate-y-1/2 whitespace-nowrap tabular-nums">
          {multiple}×<span className="font-normal sm:hidden"> work per week</span>
        </span>
      </div>
    </div>
  );
}

export function PricingPlans({ available, signedIn, trialAvailable, current }: Props) {
  const [interval, setInterval] = useState<Interval>(current?.interval ?? "YEAR");

  const offerLabel = signedIn && !trialAvailable ? "Subscribe" : "Start free trial";

  function action(planId: PlanId) {
    if (!available) {
      return (
        <button type="button" disabled className={QUIET_BUTTON}>
          Coming soon
        </button>
      );
    }
    if (!signedIn) {
      return (
        <Link
          href={`/signup?callbackUrl=${encodeURIComponent(checkoutUrl(planId, interval))}`}
          className={BUTTON}
        >
          {offerLabel}
        </Link>
      );
    }
    if (current) {
      if (current.planId === planId && current.interval === interval) {
        return (
          <button type="button" disabled className={QUIET_BUTTON}>
            Current plan
          </button>
        );
      }
      if (current.pending?.planId === planId && current.pending.interval === interval) {
        if (!current.canChange) {
          return (
            <Link href="/billing" className={QUIET_BUTTON}>
              Pay in Billing
            </Link>
          );
        }
        return (
          <button type="button" disabled className={QUIET_BUTTON}>
            Starts&nbsp;
            <LocalTime iso={current.pending.from} />
          </button>
        );
      }
      if (!current.canChange) {
        return (
          <Link href="/billing" className={QUIET_BUTTON}>
            Manage in Billing
          </Link>
        );
      }
      const label =
        current.planId === planId
          ? `Switch to ${interval === "YEAR" ? "yearly" : "monthly"}`
          : `Switch to ${PLANS[planId].name}`;
      return (
        <PlanChangeButton
          offer={{
            planId,
            interval,
            title: offerTitle(planId, interval),
            price: `${offerAmount(planId, interval)} per ${interval === "YEAR" ? "year" : "month"}`,
            amount: offerAmount(planId, interval),
          }}
          current={current}
          label={label}
          className={QUIET_BUTTON}
        />
      );
    }
    return (
      <Link href={checkoutUrl(planId, interval)} className={BUTTON}>
        {offerLabel}
      </Link>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <PeriodSwitch value={interval} onChange={setInterval} />

      <div className="flex flex-col">
        <div className={`${ROW} text-subtle text-ui-lg pb-3 max-sm:hidden`}>
          <span>Price</span>
          <span>Work per week: AI and media processing</span>
          <span>Storage</span>
          <span />
        </div>

        <ul className="border-border divide-border divide-y border-y">
          {PLAN_IDS.map((planId) => {
            const plan = PLANS[planId];
            const yearly = interval === "YEAR";
            const price = yearly ? yearlyPriceMicroUsd(plan) : plan.monthlyPriceMicroUsd;
            return (
              <li key={planId} className={`${ROW} py-6`}>
                <div className="flex items-baseline gap-3 sm:flex-col sm:gap-0.5">
                  <h2 className="font-strong text-lg">{plan.name}</h2>
                  <p className="tabular-nums">
                    <span className="text-2xl font-semibold tracking-tight">
                      {formatUsd(price)}
                    </span>
                    <span className="text-muted"> / {yearly ? "year" : "month"}</span>
                  </p>
                  {yearly && (
                    <p className="text-subtle text-ui-lg tabular-nums max-sm:hidden">
                      {formatUsd(price / 12)} a month
                    </p>
                  )}
                </div>
                <WorkClip planId={planId} />
                <p className="text-muted tabular-nums">
                  {formatStorage(plan.storageBytes)}
                  <span className="sm:hidden"> storage</span>
                </p>
                <div className="sm:justify-self-end">{action(planId)}</div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
