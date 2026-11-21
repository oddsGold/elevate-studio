import { NextResponse } from "next/server";
import { projectRoute } from "@/server/http/route";
import { listProjectAssets } from "@/server/modules/assets";

type Params = { id: string };

export const GET = projectRoute<Params>("read", async (_req, { params, userId }) => {
  const { id } = await params;
  return NextResponse.json({ assets: await listProjectAssets(userId, id) });
});
