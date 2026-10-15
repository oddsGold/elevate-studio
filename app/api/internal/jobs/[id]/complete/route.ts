import { NextResponse } from "next/server";
import { internalRoute } from "@/server/http/route";
import { completeProcessingJob } from "@/server/modules/processing";

type Params = { id: string };

export const POST = internalRoute<Params>(async (_req, { params, body }) => {
  const { id } = await params;
  const job = await completeProcessingJob(id, body);
  return NextResponse.json({ job });
});
