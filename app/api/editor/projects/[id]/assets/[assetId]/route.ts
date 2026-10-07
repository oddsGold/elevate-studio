import { NextResponse } from "next/server";
import { authedRoute } from "@/server/http/route";
import { deleteProjectAsset } from "@/server/modules/assets";

type Params = { id: string; assetId: string };

export const DELETE = authedRoute<Params>(async (_req, { params, session }) => {
  const { id, assetId } = await params;
  await deleteProjectAsset(session.user.id, id, assetId);
  return NextResponse.json({ ok: true });
});
