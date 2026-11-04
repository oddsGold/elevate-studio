import { NextResponse } from "next/server";
import { authedRoute } from "@/server/http/route";
import { presignProjectCover } from "@/server/modules/projects/cover";

type Params = { id: string };

export const POST = authedRoute<Params>(async (req, { params, session }) => {
  const { id } = await params;
  const upload = await presignProjectCover(session.user.id, id, await req.json().catch(() => ({})));
  return NextResponse.json(upload);
});
