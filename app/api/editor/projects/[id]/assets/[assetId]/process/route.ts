import { NextResponse } from "next/server";
import { authedRoute } from "@/server/http/route";
import { reprocessProjectAsset } from "@/server/modules/processing";

type Params = { id: string; assetId: string };

export const POST = authedRoute<Params>(async (_req, { params, session }) => {
  const { id, assetId } = await params;
  return NextResponse.json({ asset: await reprocessProjectAsset(session.user.id, id, assetId) });
});
