import { NextResponse } from "next/server";
import { projectRoute } from "@/server/http/route";
import { openProject, requireOwnedProject, updateProjectMetadata } from "@/server/modules/projects";
import { projectDataUrl } from "@/server/modules/projects/data";
import { toEditorProjectDTO } from "@/server/modules/projects/editor-dto";

type Params = { id: string };

export const GET = projectRoute<Params>("read", async (_req, { params, userId, viewer }) => {
  const { id } = await params;
  const project = viewer.serviceAccount
    ? await requireOwnedProject(userId, id)
    : await openProject(userId, id);
  return NextResponse.json({
    project: toEditorProjectDTO(project),
    projectDataUrl: await projectDataUrl(project),
    exportDownloadUrl: null,
  });
});

export const PATCH = projectRoute<Params>("write", async (req, { params, userId }) => {
  const { id } = await params;
  const project = await updateProjectMetadata(userId, id, await req.json().catch(() => ({})));
  return NextResponse.json({ project: toEditorProjectDTO(project) });
});
