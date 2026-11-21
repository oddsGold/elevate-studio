import { NextResponse } from "next/server";
import { projectRoute } from "@/server/http/route";
import { presignProjectData } from "@/server/modules/projects/data";

type Params = { id: string };

export const POST = projectRoute<Params>("write", async (req, { params, userId }) => {
  const { id } = await params;
  const upload = await presignProjectData(userId, id, await req.json().catch(() => ({})));
  return NextResponse.json(upload);
});
