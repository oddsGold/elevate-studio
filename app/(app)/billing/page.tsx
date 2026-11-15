import type { Metadata } from "next";
import { PlaceholderPage } from "@/shared/components/shared";
import { billingOwnerOf } from "@/server/modules/usage/period";
import { requireUser } from "@/server/session";
import { PLANS, type PlanId } from "@/shared/constants/plans";

export const metadata: Metadata = { title: "Billing" };

function lastDayOf(endsAt: Date) {
  return new Date(endsAt.getTime() - 1).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default async function BillingPage() {
  const viewer = await requireUser();
  const { grant } = await billingOwnerOf(viewer.userId);
  if (!grant) return <PlaceholderPage title="Billing" />;

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-3 px-6 py-16">
      <h1 className="text-3xl font-semibold">Billing</h1>
      <p className="text-lg">
        {grant.unlimited ? "Unlimited" : `Plan ${PLANS[grant.planId as PlanId].name}`} · provided by
        Elevate Studio, no payment needed
      </p>
      {grant.endsAt && <p className="text-muted text-sm">Until {lastDayOf(grant.endsAt)}</p>}
    </main>
  );
}
