import { NextResponse } from "next/server";
import { projectRoute } from "@/server/http/route";
import { deleteProjectAssetProxyRange } from "@/server/modules/processing";

type Params = { id: string; assetId: string; rangeId: string };

export const DELETE = projectRoute<Params>("remove", async (_req, { params, userId }) => {
  const { id, assetId, rangeId } = await params;
  await deleteProjectAssetProxyRange(userId, id, assetId, rangeId);
  return NextResponse.json({ ok: true });
});
