import { NextResponse } from "next/server";
import { authedRoute } from "@/server/http/route";
import { listProjectAssets } from "@/server/modules/assets";

type Params = { id: string };

export const GET = authedRoute<Params>(async (_req, { params, session }) => {
  const { id } = await params;
  return NextResponse.json({ assets: await listProjectAssets(session.user.id, id) });
});
