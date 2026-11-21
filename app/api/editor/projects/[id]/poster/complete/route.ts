import { NextResponse } from "next/server";
import { projectRoute } from "@/server/http/route";
import { completeProjectCover } from "@/server/modules/projects/cover";
import { toEditorProjectDTO } from "@/server/modules/projects/editor-dto";

type Params = { id: string };

export const POST = projectRoute<Params>("write", async (req, { params, userId }) => {
  const { id } = await params;
  const project = await completeProjectCover(userId, id, await req.json().catch(() => ({})));
  return NextResponse.json({ project: toEditorProjectDTO(project) });
});
