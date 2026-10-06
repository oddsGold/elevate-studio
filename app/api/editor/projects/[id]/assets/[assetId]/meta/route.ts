import { NextResponse } from "next/server";
import { authedRoute } from "@/server/http/route";
import { setAssetTags } from "@/server/modules/assets";

type Params = { id: string; assetId: string };

export const PATCH = authedRoute<Params>(async (req, { params, session }) => {
  const { id, assetId } = await params;
  const asset = await setAssetTags(
    session.user.id,
    id,
    assetId,
    await req.json().catch(() => ({})),
  );
  return NextResponse.json({ asset });
});
