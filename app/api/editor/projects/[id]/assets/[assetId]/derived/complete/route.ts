import { NextResponse } from "next/server";
import { projectRoute } from "@/server/http/route";
import { completeDerived } from "@/server/modules/assets";
import { toEditorAssetDTO } from "@/server/modules/assets/editor-dto";

type Params = { id: string; assetId: string };

export const POST = projectRoute<Params>("write", async (req, { params, userId }) => {
  const { id, assetId } = await params;
  const asset = await completeDerived(userId, id, assetId, await req.json().catch(() => ({})));
  return NextResponse.json({ asset: toEditorAssetDTO(asset) });
});
