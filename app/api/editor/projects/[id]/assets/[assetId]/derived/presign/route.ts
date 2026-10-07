import { NextResponse } from "next/server";
import { authedRoute } from "@/server/http/route";
import { presignDerived } from "@/server/modules/assets";

type Params = { id: string; assetId: string };

export const POST = authedRoute<Params>(async (req, { params, session }) => {
  const { id, assetId } = await params;
  return NextResponse.json(
    await presignDerived(session.user.id, id, assetId, await req.json().catch(() => ({}))),
  );
});
