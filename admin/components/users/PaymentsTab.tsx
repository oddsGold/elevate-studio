import { FileText } from "lucide-react";
import type { PaymentPurpose, UserBilling } from "@/server/modules/admin-users/card";
import type { BillingPaymentStatus } from "@/server/modules/billing/manage";
import ComponentCard from "@admin/components/common/ComponentCard";
import Badge from "@admin/components/ui/badge/Badge";
import { Cell, Note, SimpleTable } from "@admin/components/users/CardParts";
import { formatDateTime, formatMoney } from "@admin/components/users/format";

const PURPOSES: Record<PaymentPurpose, string> = {
  SUBSCRIPTION: "Subscription",
  USAGE_RESET: "Usage reset",
  PLAN_CHANGE: "Plan change",
  TRIAL_START: "Trial start",
};

const STATUSES: Record<
  BillingPaymentStatus,
  { label: string; color: "success" | "error" | "warning" | "light" }
> = {
  PAID: { label: "Paid", color: "success" },
  REFUNDED: { label: "Refunded", color: "warning" },
  FAILED: { label: "Failed", color: "error" },
  PENDING: { label: "Pending", color: "light" },
};

export default function PaymentsTab({ userId, billing }: { userId: string; billing: UserBilling }) {
  return (
    <ComponentCard title="Payments" desc="From Whop, the newest first.">
      {!billing.connected ? (
        <Note>This user has never paid through Whop.</Note>
      ) : !billing.payments ? (
        <Note>Whop didn&apos;t answer. Reload the page in a minute.</Note>
      ) : (
        <SimpleTable
          columns={["Date", "For", "Amount", "Charged", "Card", "Status", ""]}
          empty="No payments yet."
        >
          {billing.payments.map((payment) => (
            <tr key={payment.id}>
              <Cell muted>{formatDateTime(payment.at)}</Cell>
              <Cell>{PURPOSES[payment.purpose]}</Cell>
              <Cell>{formatMoney(payment.amount)}</Cell>
              <Cell muted>{payment.charged ? formatMoney(payment.charged) : "—"}</Cell>
              <Cell muted>{payment.card ?? "—"}</Cell>
              <Cell>
                <Badge size="sm" color={STATUSES[payment.status].color}>
                  {STATUSES[payment.status].label}
                </Badge>
              </Cell>
              <Cell>
                {payment.receipt && (
                  <a
                    href={`/users/${userId}/payments/${payment.id}/receipt`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-brand-500 hover:text-brand-600 inline-flex items-center gap-1.5 font-medium"
                  >
                    <FileText className="h-4 w-4" />
                    Receipt
                  </a>
                )}
              </Cell>
            </tr>
          ))}
        </SimpleTable>
      )}
    </ComponentCard>
  );
}
