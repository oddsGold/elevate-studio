import { NextResponse } from "next/server";
import { projectRoute } from "@/server/http/route";
import { deleteProjectAsset } from "@/server/modules/assets";

type Params = { id: string; assetId: string };

export const DELETE = projectRoute<Params>("remove", async (_req, { params, userId }) => {
  const { id, assetId } = await params;
  await deleteProjectAsset(userId, id, assetId);
  return NextResponse.json({ ok: true });
});
