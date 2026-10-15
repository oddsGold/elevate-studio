import { NextResponse } from "next/server";
import { cronRoute } from "@/server/http/route";
import { sweepProcessingJobs } from "@/server/modules/processing";

export const maxDuration = 60;

export const GET = cronRoute(async () => NextResponse.json(await sweepProcessingJobs()));
