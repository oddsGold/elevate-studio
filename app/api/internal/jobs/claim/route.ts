import { NextResponse } from "next/server";
import { internalRoute } from "@/server/http/route";
import { claimProcessingJobs } from "@/server/modules/processing";

export const POST = internalRoute(async (_req, { body }) => {
  return NextResponse.json(await claimProcessingJobs(body));
});
