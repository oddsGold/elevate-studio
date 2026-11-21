import { NextResponse } from "next/server";
import { projectRoute } from "@/server/http/route";
import { presignDerived } from "@/server/modules/assets";

type Params = { id: string; assetId: string };

export const POST = projectRoute<Params>("write", async (req, { params, userId }) => {
  const { id, assetId } = await params;
  return NextResponse.json(
    await presignDerived(userId, id, assetId, await req.json().catch(() => ({}))),
  );
});
