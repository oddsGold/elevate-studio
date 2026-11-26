import { NextResponse } from "next/server";
import { cronRoute } from "@/server/http/route";
import { chargeDueChanges } from "@/server/modules/billing/plan-change";

export const maxDuration = 60;

export const GET = cronRoute(async () => NextResponse.json(await chargeDueChanges()));
