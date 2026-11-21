import { NextResponse } from "next/server";
import { projectRoute } from "@/server/http/route";
import { completeProjectData } from "@/server/modules/projects/data";
import { toEditorProjectDTO } from "@/server/modules/projects/editor-dto";

type Params = { id: string };

export const POST = projectRoute<Params>("write", async (req, { params, userId }) => {
  const { id } = await params;
  const project = await completeProjectData(userId, id, await req.json().catch(() => ({})));
  return NextResponse.json({ project: toEditorProjectDTO(project) });
});
