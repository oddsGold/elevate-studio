import { NextResponse } from "next/server";
import { authedRoute } from "@/server/http/route";
import { completeProjectCover } from "@/server/modules/projects/cover";
import { toEditorProjectDTO } from "@/server/modules/projects/editor-dto";

type Params = { id: string };

export const POST = authedRoute<Params>(async (req, { params, session }) => {
  const { id } = await params;
  const project = await completeProjectCover(
    session.user.id,
    id,
    await req.json().catch(() => ({})),
  );
  return NextResponse.json({ project: toEditorProjectDTO(project) });
});
