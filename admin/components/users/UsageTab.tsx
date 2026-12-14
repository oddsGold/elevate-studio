import type { UserCard } from "@/server/modules/admin-users/card";
import { formatCost } from "@admin/components/dashboard/format";
import ComponentCard from "@admin/components/common/ComponentCard";
import Badge from "@admin/components/ui/badge/Badge";
import { Cell, Fields, Note, SimpleTable } from "@admin/components/users/CardParts";
import UsageActions from "@admin/components/users/UsageActions";
import { formatDate, formatDateTime, formatShare, planName } from "@admin/components/users/format";

const ENTRY_KINDS: Record<string, string> = {
  CHAT: "AI chat",
  PIPELINE: "AI pipeline",
  TRANSCRIBE: "Transcription",
  AUTOMASK: "Auto mask",
  PROXY: "Proxy",
  PREVIEW: "Preview",
};

const RESET_STATUSES: Record<string, string> = {
  PENDING: "Waiting for payment",
  PAID: "In stock",
  APPLIED: "Used",
  EXPIRED: "Expired",
  FAILED: "Payment failed",
};

const cost = (microUsd: bigint | null) => (microUsd === null ? "—" : formatCost(Number(microUsd)));

export default function UsageTab({
  user,
  canAdjust,
  canReset,
}: {
  user: UserCard;
  canAdjust: boolean;
  canReset: boolean;
}) {
  const { week, weeks, entries, resets, resetsInStock } = user.usage;
  return (
    <div className="space-y-6">
      <ComponentCard title="This week">
        {user.unlimited ? (
          <Note>Unlimited free access — the weekly limit doesn&apos;t apply.</Note>
        ) : week ? (
          <>
            <Fields
              items={[
                ["Week", `${formatDateTime(week.startsAt)} – ${formatDateTime(week.endsAt)}`],
                ["Used", `${formatShare(week.usedShare)} of the limit`],
                ["Limit", cost(week.budgetMicroUsd)],
                ["Spent", cost(week.usedMicroUsd)],
                ["Reserved for running work", cost(week.heldMicroUsd)],
                ["Last reset", formatDateTime(week.lastResetAt)],
                ["Resets in stock", String(resetsInStock)],
              ]}
            />
            {(canAdjust || canReset) && (
              <UsageActions
                userId={user.id}
                budgetMicroUsd={Number(week.budgetMicroUsd)}
                usedMicroUsd={Number(week.usedMicroUsd)}
                canAdjust={canAdjust}
                canReset={canReset}
              />
            )}
          </>
        ) : (
          <Note>
            No week is open right now. With an active plan, the next one opens when the user comes
            back.
          </Note>
        )}
      </ComponentCard>

      <ComponentCard title="Past weeks">
        <SimpleTable columns={["Week", "Plan", "Used", "Spent", "Limit"]} empty="No weeks yet.">
          {weeks.map((item) => (
            <tr key={item.id}>
              <Cell>
                {formatDate(item.startsAt)} – {formatDate(item.endsAt)}
                {item.current && (
                  <span className="ml-2">
                    <Badge size="sm" color="info">
                      Now
                    </Badge>
                  </span>
                )}
              </Cell>
              <Cell muted>{planName(item.planId)}</Cell>
              <Cell muted>{formatShare(item.usedShare)}</Cell>
              <Cell muted>{cost(item.usedMicroUsd)}</Cell>
              <Cell muted>{cost(item.budgetMicroUsd)}</Cell>
            </tr>
          ))}
        </SimpleTable>
      </ComponentCard>

      <ComponentCard title="Charges" desc="The latest charges against the weekly limit.">
        <SimpleTable
          columns={["Time", "What", "File", "Share of the week", "Charged", "Our cost"]}
          empty="Nothing was charged yet."
        >
          {entries.map((entry) => (
            <tr key={entry.id}>
              <Cell muted>{formatDateTime(entry.at)}</Cell>
              <Cell>
                {entry.type === "DEBIT"
                  ? (ENTRY_KINDS[entry.kind ?? ""] ?? entry.kind ?? "Charge")
                  : entry.type === "RESET"
                    ? entry.free
                      ? "Free reset"
                      : "Reset"
                    : "Correction"}
                {entry.reason && (
                  <span className="text-theme-xs block text-gray-500 dark:text-gray-400">
                    {entry.reason}
                  </span>
                )}
              </Cell>
              <Cell muted>{entry.assetName ?? "—"}</Cell>
              <Cell muted>{formatShare(entry.share)}</Cell>
              <Cell muted>{cost(entry.amountMicroUsd)}</Cell>
              <Cell muted>{cost(entry.costMicroUsd)}</Cell>
            </tr>
          ))}
        </SimpleTable>
      </ComponentCard>

      <ComponentCard title="Resets">
        <SimpleTable
          columns={["Bought", "Price", "State", "Paid", "Used", "Expires"]}
          empty="No resets yet."
        >
          {resets.map((reset) => (
            <tr key={reset.id}>
              <Cell muted>{formatDateTime(reset.createdAt)}</Cell>
              <Cell muted>{cost(reset.priceMicroUsd)}</Cell>
              <Cell>{RESET_STATUSES[reset.status] ?? reset.status}</Cell>
              <Cell muted>{formatDate(reset.paidAt)}</Cell>
              <Cell muted>{formatDate(reset.appliedAt)}</Cell>
              <Cell muted>{formatDate(reset.expiresAt)}</Cell>
            </tr>
          ))}
        </SimpleTable>
      </ComponentCard>
    </div>
  );
}
