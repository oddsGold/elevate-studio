import { NextResponse } from "next/server";
import { authedRoute } from "@/server/http/route";
import { presignProjectData } from "@/server/modules/projects/data";

type Params = { id: string };

export const POST = authedRoute<Params>(async (req, { params, session }) => {
  const { id } = await params;
  const upload = await presignProjectData(session.user.id, id, await req.json().catch(() => ({})));
  return NextResponse.json(upload);
});
