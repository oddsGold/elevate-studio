import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { billingAvailable, getBillingAccount } from "@/server/modules/billing/account";
import { startCardChange } from "@/server/modules/billing/manage";
import { requireUser } from "@/server/session";
import { CardChangeForm } from "@/shared/components/shared/billing-actions";

export const metadata: Metadata = { title: "Change card" };

export default async function ChangeCardPage() {
  const viewer = await requireUser();
  if (!billingAvailable() || !(await getBillingAccount(viewer.userId)).subscribed) {
    redirect("/billing");
  }
  const setup = await startCardChange(viewer.userId);

  return (
    <main className="mx-auto grid max-w-5xl gap-10 px-6 py-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
      <section className="flex flex-col gap-4">
        <h1 className="text-3xl font-semibold tracking-tight">Change card</h1>
        <ul className="text-muted flex flex-col gap-1">
          <li>Nothing is charged now. Your next payments use the new card.</li>
          <li>If your last payment failed, we retry it on the new card right away.</li>
        </ul>
        <Link href="/billing" className="text-brand hover:text-brand-hover w-fit">
          Back to billing
        </Link>
      </section>

      <section aria-label="Card">
        <CardChangeForm
          checkoutId={setup.checkoutId}
          environment={setup.environment}
          returnUrl={setup.returnUrl}
          email={viewer.email}
        />
      </section>
    </main>
  );
}
