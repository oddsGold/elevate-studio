import { NextResponse } from "next/server";
import { cronRoute } from "@/server/http/route";
import { recordDailyStats } from "@/server/modules/stats";

export const maxDuration = 60;

export const GET = cronRoute(async () => NextResponse.json(await recordDailyStats()));
