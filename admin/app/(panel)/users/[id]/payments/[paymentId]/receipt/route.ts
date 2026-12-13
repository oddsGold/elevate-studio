import { env } from "@/server/env";
import { billingAvailable } from "@/server/modules/billing/account";
import { receiptUrl } from "@/server/modules/billing/manage";
import { can, getAdmin } from "@admin/server/session";

export async function GET(
  _request: Request,
  { params }: RouteContext<"/users/[id]/payments/[paymentId]/receipt">,
) {
  const admin = await getAdmin();
  if (!admin || !admin.twoFactorEnabled || !can(admin, "users.view")) {
    return new Response("Not found", { status: 404 });
  }
  if (!env.BILLING_ENABLED || !billingAvailable()) {
    return new Response("Not found", { status: 404 });
  }

  const { id, paymentId } = await params;
  const url = await receiptUrl(id, paymentId).catch(() => null);
  if (!url) return new Response("Receipt not found", { status: 404 });
  return new Response(null, {
    status: 303,
    headers: { Location: url, "Cache-Control": "no-store" },
  });
}
