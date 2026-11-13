import { NextResponse } from "next/server";
import { authedRoute } from "@/server/http/route";
import {
  getUsageSummary,
  serviceAccountUsageDTO,
  toEditorUsageDTO,
} from "@/server/modules/usage/summary";

export const GET = authedRoute(async (_req, { viewer }) => {
  if (viewer.serviceAccount) return NextResponse.json({ usage: serviceAccountUsageDTO() });
  const summary = await getUsageSummary(viewer.userId);
  return NextResponse.json({ usage: toEditorUsageDTO(summary) });
});
