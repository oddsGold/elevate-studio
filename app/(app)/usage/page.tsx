import type { Metadata } from "next";
import Link from "next/link";
import { usageResets } from "@/server/modules/billing/usage-reset";
import { getUsageSummary } from "@/server/modules/usage/summary";
import { requireUser } from "@/server/session";
import { LocalTime } from "@/shared/components/shared/local-time";
import {
  StoredUsageReset,
  UsageResetBuyButton,
  UsageResetPending,
} from "@/shared/components/shared/usage-reset";
import { BILLING, PLANS } from "@/shared/constants/plans";
import { formatUsd } from "@/shared/lib/format";
import { formatShare, usageEntryLabel, usageGroups } from "@/shared/lib/usage";

export const metadata: Metadata = { title: "Usage" };

const RESET_FIRST_FROM = 0.9;
const RESET_ASK_AGAIN_BELOW = 0.25;

export default async function UsagePage({ searchParams }: PageProps<"/usage">) {
  const [viewer, { reset }] = await Promise.all([requireUser(), searchParams]);
  const [usage, foundResets] = await Promise.all([
    getUsageSummary(viewer.userId, { recent: true }),
    usageResets(viewer.userId),
  ]);
  const used = Math.min(usage.usedShare, 1);
  const held = Math.min(usage.heldShare, 1 - used);
  const resets = usage.week && !usage.unlimited ? foundResets : null;
  const resetFirst = usage.usedShare >= RESET_FIRST_FROM || !usage.canUseAi;
  const hasUsable = Boolean(resets?.stored.some((reset) => reset.usable));

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-8 px-6 py-16">
      <h1 className="text-3xl font-semibold">Usage</h1>

      {reset === "saved" && (
        <p role="status" className="text-muted">
          Your usage is reset. This week starts again from 0%.
        </p>
      )}
      {reset === "bought" && (
        <p role="status" className="text-muted">
          Your reset is bought. Use it below whenever you need it.
        </p>
      )}
      {reset === "done" && <UsageResetPending paused={!usage.canUseAi} />}

      {!usage.billingEnabled ? (
        <p className="text-muted text-sm">Billing is off — limits are not enforced yet.</p>
      ) : (
        usage.unlimited && <p className="text-muted text-sm">Your access has no weekly limit.</p>
      )}

      {!usage.week ? (
        <section className="flex flex-col gap-3">
          <p>
            {usage.status === "PAST_DUE"
              ? "Your payment is overdue."
              : "You need an active subscription to use AI and media processing."}
          </p>
          <Link href="/billing" className="text-brand hover:text-brand-hover w-fit">
            Go to billing
          </Link>
        </section>
      ) : (
        <>
          <section className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between gap-4">
              <h2 className="text-lg font-medium">This week</h2>
              <p className="text-muted text-sm">
                Resets <LocalTime iso={usage.week.endsAt.toISOString()} />
              </p>
            </div>
            <p className="text-4xl font-semibold">{formatShare(usage.usedShare)}</p>
            <div
              className="bg-raised flex h-2 overflow-hidden rounded-full"
              role="progressbar"
              aria-label="Weekly usage"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(used * 100)}
            >
              <div className="bg-brand" style={{ width: `${used * 100}%` }} />
              <div className="bg-brand/40" style={{ width: `${held * 100}%` }} />
            </div>
            {usage.heldShare > 0 && (
              <p className="text-muted text-sm">
                {formatShare(usage.heldShare)} more is held for work in progress.
              </p>
            )}
            {!usage.canProcess ? (
              <p className="text-danger-text text-sm">
                The weekly limit is used up. AI, media processing, new projects and uploads are
                paused until it resets.
              </p>
            ) : !usage.canUseAi ? (
              <p className="text-danger-text text-sm">
                AI and proxies are paused until the week resets. Thumbnails and waveforms still
                work.
              </p>
            ) : null}
          </section>

          {resets && (resets.offer || resets.stored.length > 0) && (
            <section className="flex flex-col gap-3">
              <h2 className="text-lg font-medium">Usage resets</h2>
              <p className="text-muted text-sm">
                A reset brings this week&apos;s usage back to 0%. Each one is yours for{" "}
                {BILLING.usageResetValidDays} days, and you can keep up to{" "}
                {BILLING.usageResetMaxUnused} unused.
              </p>
              {resets.stored.length > 0 && (
                <ul className="border-border divide-border divide-y rounded-lg border">
                  {resets.stored.map((stored) => (
                    <StoredUsageReset
                      key={stored.id}
                      resetId={stored.id}
                      planName={PLANS[stored.planId].name}
                      expiresAt={stored.expiresAt.toISOString()}
                      weekEndsAt={usage.week!.endsAt.toISOString()}
                      usable={stored.usable}
                      primary={resetFirst}
                      lowUse={
                        usage.usedShare < RESET_ASK_AGAIN_BELOW
                          ? formatShare(usage.usedShare)
                          : null
                      }
                    />
                  ))}
                </ul>
              )}
              {resets.offer && (
                <UsageResetBuyButton
                  price={formatUsd(resets.offer.priceMicroUsd)}
                  primary={resetFirst && !hasUsable}
                  full={resets.full}
                  paused={!usage.canUseAi}
                  validDays={BILLING.usageResetValidDays}
                  maxUnused={BILLING.usageResetMaxUnused}
                />
              )}
              {resets.full && (
                <p className="text-muted text-sm">
                  You have {BILLING.usageResetMaxUnused} unused resets. Use one before buying
                  another.
                </p>
              )}
            </section>
          )}

          <section className="flex flex-col gap-3">
            <h2 className="text-lg font-medium">By feature</h2>
            <ul className="border-border divide-border divide-y rounded-lg border">
              {usageGroups(usage.byKind).map((group) => (
                <li key={group.label} className="flex justify-between px-4 py-3">
                  <span>{group.label}</span>
                  <span className="text-muted">{formatShare(group.share)}</span>
                </li>
              ))}
              {usage.adjustedShare !== 0 && (
                <li className="flex justify-between px-4 py-3">
                  <span>Corrections</span>
                  <span className="text-muted">{formatShare(usage.adjustedShare)}</span>
                </li>
              )}
            </ul>
          </section>

          <section className="flex flex-col gap-3">
            <h2 className="text-lg font-medium">Recent activity</h2>
            {usage.recent.length === 0 ? (
              <p className="text-muted text-sm">Nothing used this week yet.</p>
            ) : (
              <ul className="border-border divide-border divide-y rounded-lg border">
                {usage.recent.map((entry) => (
                  <li key={entry.id} className="flex items-baseline gap-4 px-4 py-3">
                    <span className="min-w-0 flex-1 truncate" title={entry.assetName ?? undefined}>
                      {usageEntryLabel(entry)}
                      {entry.assetName && <span className="text-muted"> · {entry.assetName}</span>}
                    </span>
                    <span className="text-muted shrink-0 text-sm">
                      <LocalTime iso={entry.at.toISOString()} />
                    </span>
                    <span className="text-muted w-16 shrink-0 text-right">
                      {formatShare(entry.share)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </main>
  );
}
