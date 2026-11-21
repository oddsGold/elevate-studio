import { NextResponse } from "next/server";
import { projectRoute } from "@/server/http/route";
import { reprocessProjectAsset } from "@/server/modules/processing";

type Params = { id: string; assetId: string };

export const POST = projectRoute<Params>("write", async (_req, { params, userId, viewer }) => {
  const { id, assetId } = await params;
  const asset = await reprocessProjectAsset(userId, id, assetId, {
    billable: !viewer.serviceAccount,
  });
  return NextResponse.json({ asset });
});
