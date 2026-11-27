import "server-only";
import { unprocessable } from "@/server/http/errors";
import type { ManageApi, WhopPaymentStatus } from "./manage";

export type ChargeOutcome =
  | { status: "paid" }
  | { status: "pending" }
  | { status: "action"; url: string }
  | { status: "failed"; message: string };

export async function savedCard(
  user: { whopMemberId: string | null; whopPaymentMethodId: string | null },
  api: Pick<ManageApi, "listCards">,
) {
  if (!user.whopMemberId) throw unprocessable("No card on file", { code: "NO_CARD" });
  if (user.whopPaymentMethodId) {
    return { memberId: user.whopMemberId, paymentMethodId: user.whopPaymentMethodId };
  }
  const cards = await api.listCards(user.whopMemberId);
  const latest = cards.sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  if (!latest) throw unprocessable("No card on file", { code: "NO_CARD" });
  return { memberId: user.whopMemberId, paymentMethodId: latest.id };
}

function redirectUrl(action: WhopPaymentStatus["next_action"]) {
  if (action?.type !== "redirect" || !action.data || typeof action.data !== "object") return null;
  const url = (action.data as { url?: unknown }).url;
  return typeof url === "string" && url ? url : null;
}

export function chargeOutcome(status: WhopPaymentStatus, buyerPresent: boolean): ChargeOutcome {
  if (status.status === "succeeded") return { status: "paid" };
  if (status.status === "canceled") {
    return { status: "failed", message: status.last_payment_error?.message ?? "Payment canceled" };
  }
  if (status.status === "requires_action") {
    const url = redirectUrl(status.next_action);
    if (buyerPresent && url) return { status: "action", url };
    return { status: "failed", message: "Your bank asked to confirm the payment" };
  }
  if (status.status === "requires_confirmation" && status.last_payment_error) {
    return {
      status: "failed",
      message: status.last_payment_error.message ?? "The payment didn't go through",
    };
  }
  return { status: "pending" };
}
