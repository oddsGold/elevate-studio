import { NextResponse } from "next/server";
import { projectRoute } from "@/server/http/route";
import { requestProjectAssetProxies } from "@/server/modules/processing";

type Params = { id: string; assetId: string };

export const POST = projectRoute<Params>("write", async (req, { params, userId, viewer }) => {
  const { id, assetId } = await params;
  return NextResponse.json(
    await requestProjectAssetProxies(userId, id, assetId, await req.json().catch(() => ({})), {
      billable: !viewer.serviceAccount,
    }),
  );
});
