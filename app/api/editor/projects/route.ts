import { NextResponse } from "next/server";
import { z } from "zod";
import { authedRoute } from "@/server/http/route";
import { createProject, listRecentProjects } from "@/server/modules/projects";
import { toEditorProjectDTO } from "@/server/modules/projects/editor-dto";
import { ownUserId } from "@/server/viewer";

const createBody = z.object({ name: z.string().optional() });

export const GET = authedRoute(async (_req, { viewer }) => {
  const projects = viewer.serviceAccount ? [] : await listRecentProjects(viewer.userId);
  return NextResponse.json({ projects: projects.map(toEditorProjectDTO) });
});

export const POST = authedRoute(async (req, { viewer }) => {
  const { name } = createBody.parse(await req.json().catch(() => ({})));
  const project = await createProject(ownUserId(viewer), name);
  return NextResponse.json({ project: toEditorProjectDTO(project) }, { status: 201 });
});
