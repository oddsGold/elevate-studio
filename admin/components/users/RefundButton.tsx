"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AUDIT_ACTIONS } from "@/server/modules/admin-audit/catalog";
import FormError from "@admin/components/auth/FormError";
import ReasonField from "@admin/components/common/ReasonField";
import InputField from "@admin/components/form/InputField";
import Alert from "@admin/components/ui/alert/Alert";
import Button from "@admin/components/ui/button/Button";
import { Modal } from "@admin/components/ui/modal/Modal";
import { refundAction } from "@admin/app/actions/billing";
import { formatMoney } from "@admin/components/users/format";

type Money = { currency: string; amount: string };

export default function RefundButton({
  userId,
  paymentId,
  paidAt,
  amount,
  refunded,
  resetPayment,
}: {
  userId: string;
  paymentId: string;
  paidAt: string;
  amount: Money;
  refunded: Money | null;
  resetPayment: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const left =
    Math.round(Number(amount.amount) * 100) - Math.round(Number(refunded?.amount ?? 0) * 100);
  const leftMoney = { currency: amount.currency, amount: (left / 100).toFixed(2) };

  const close = () => {
    setOpen(false);
    setValue("");
    setReason("");
    setError(null);
  };

  const submit = () => {
    setError(null);
    const partial = value.trim() ? Number(value.replace(",", ".")) : null;
    if (partial !== null && !(partial > 0)) {
      setError("Enter the amount to refund, or leave it empty to refund everything left.");
      return;
    }
    startTransition(async () => {
      const result = await refundAction(userId, { paymentId, amount: partial }, reason);
      if (!result.ok) return setError(result.error);
      close();
      setNotice(`Refunded ${formatMoney(result.data.amount)}.`);
      router.refresh();
    });
  };

  return (
    <>
      <Button size="sm" variant="outline" disabled={isPending} onClick={() => setOpen(true)}>
        Refund
      </Button>
      {notice && (
        <span className="text-success-600 dark:text-success-500 ms-2 text-xs">{notice}</span>
      )}
      <Modal isOpen={open} onClose={close} className="m-4 max-w-[500px]">
        <form
          className="rounded-2xl bg-white p-6 text-start lg:p-8 dark:bg-gray-900"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <h4 className="text-xl font-semibold text-gray-800 dark:text-white/90">
            Refund the payment
          </h4>
          <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
            Payment of {formatMoney(amount)} on {paidAt}
            {refunded ? `, ${formatMoney(refunded)} already refunded` : ""}. Whop returns the money
            to the card and emails the buyer.
          </p>
          <div className="mt-6 space-y-5">
            <InputField
              id="refund-amount"
              type="number"
              step={0.01}
              min="0.01"
              max={leftMoney.amount}
              label={`Amount in ${amount.currency.toUpperCase()} (empty refunds all ${formatMoney(leftMoney)} left)`}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
            <Alert
              variant="info"
              title="Access stays as it is"
              message={
                resetPayment
                  ? "The usage reset stays applied. Correct the usage separately if needed."
                  : "The subscription keeps running. Cancel it separately if the user should lose the plan."
              }
            />
            <ReasonField
              id="refund-reason"
              rule={AUDIT_ACTIONS["billing.refund"].reason}
              value={reason}
              onChange={setReason}
            />
            <FormError message={error} />
          </div>
          <div className="mt-8 flex items-center justify-end gap-3">
            <Button size="sm" variant="outline" type="button" onClick={close}>
              Cancel
            </Button>
            <Button size="sm" type="submit" disabled={isPending || !reason.trim()}>
              {isPending ? "Refunding..." : "Refund"}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
