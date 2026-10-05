import { NextResponse } from "next/server";
import { authedRoute } from "@/server/http/route";
import { openProject, updateProjectMetadata } from "@/server/modules/projects";
import { projectDataUrl } from "@/server/modules/projects/data";
import { toEditorProjectDTO } from "@/server/modules/projects/editor-dto";

type Params = { id: string };

export const GET = authedRoute<Params>(async (_req, { params, session }) => {
  const { id } = await params;
  const project = await openProject(session.user.id, id);
  return NextResponse.json({
    project: toEditorProjectDTO(project),
    projectDataUrl: await projectDataUrl(project),
    exportDownloadUrl: null,
  });
});

export const PATCH = authedRoute<Params>(async (req, { params, session }) => {
  const { id } = await params;
  const project = await updateProjectMetadata(
    session.user.id,
    id,
    await req.json().catch(() => ({})),
  );
  return NextResponse.json({ project: toEditorProjectDTO(project) });
});
