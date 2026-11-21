import { NextResponse } from "next/server";
import { projectRoute } from "@/server/http/route";
import { setAssetTags } from "@/server/modules/assets";

type Params = { id: string; assetId: string };

export const PATCH = projectRoute<Params>("write", async (req, { params, userId }) => {
  const { id, assetId } = await params;
  const asset = await setAssetTags(userId, id, assetId, await req.json().catch(() => ({})));
  return NextResponse.json({ asset });
});
