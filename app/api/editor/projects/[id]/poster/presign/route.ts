import { NextResponse } from "next/server";
import { projectRoute } from "@/server/http/route";
import { presignProjectCover } from "@/server/modules/projects/cover";

type Params = { id: string };

export const POST = projectRoute<Params>("write", async (req, { params, userId }) => {
  const { id } = await params;
  const upload = await presignProjectCover(userId, id, await req.json().catch(() => ({})));
  return NextResponse.json(upload);
});
