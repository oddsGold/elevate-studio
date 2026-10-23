import { NextResponse } from "next/server";
import { authedRoute } from "@/server/http/route";
import { requestProjectAssetProxies } from "@/server/modules/processing";

type Params = { id: string; assetId: string };

export const POST = authedRoute<Params>(async (req, { params, session }) => {
  const { id, assetId } = await params;
  const asset = await requestProjectAssetProxies(
    session.user.id,
    id,
    assetId,
    await req.json().catch(() => ({})),
  );
  return NextResponse.json({ asset });
});
