import { NextResponse } from "next/server";
import { authedRoute } from "@/server/http/route";
import { completeDerived } from "@/server/modules/assets";
import { toEditorAssetDTO } from "@/server/modules/assets/editor-dto";

type Params = { id: string; assetId: string };

export const POST = authedRoute<Params>(async (req, { params, session }) => {
  const { id, assetId } = await params;
  const asset = await completeDerived(
    session.user.id,
    id,
    assetId,
    await req.json().catch(() => ({})),
  );
  return NextResponse.json({ asset: toEditorAssetDTO(asset) });
});
