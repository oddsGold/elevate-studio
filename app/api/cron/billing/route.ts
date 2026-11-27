import { NextResponse } from "next/server";
import { cronRoute } from "@/server/http/route";
import { chargeDueChanges } from "@/server/modules/billing/plan-change";
import { expireUsageResets } from "@/server/modules/billing/usage-reset";

export const maxDuration = 60;

export const GET = cronRoute(async () => {
  const resets = await expireUsageResets();
  return NextResponse.json({ ...(await chargeDueChanges()), resets });
});
