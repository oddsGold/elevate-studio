import { NextResponse } from "next/server";
import { authedRoute } from "@/server/http/route";
import { deleteProjectAssetProxyRange } from "@/server/modules/processing";

type Params = { id: string; assetId: string; rangeId: string };

export const DELETE = authedRoute<Params>(async (_req, { params, session }) => {
  const { id, assetId, rangeId } = await params;
  await deleteProjectAssetProxyRange(session.user.id, id, assetId, rangeId);
  return NextResponse.json({ ok: true });
});
