import { NextResponse } from "next/server";
import { authedRoute } from "@/server/http/route";
import { getUsageSummary, toEditorUsageDTO } from "@/server/modules/usage/summary";

export const GET = authedRoute(async (_req, { session }) => {
  const summary = await getUsageSummary(session.user.id);
  return NextResponse.json({ usage: toEditorUsageDTO(summary) });
});
