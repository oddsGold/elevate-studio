import { NextResponse } from "next/server";
import { z } from "zod";
import { authedRoute } from "@/server/http/route";
import { createProject, listRecentProjects } from "@/server/modules/projects";
import { toEditorProjectDTO } from "@/server/modules/projects/editor-dto";

const createBody = z.object({ name: z.string().optional() });

export const GET = authedRoute(async (_req, { session }) => {
  const projects = await listRecentProjects(session.user.id);
  return NextResponse.json({ projects: projects.map(toEditorProjectDTO) });
});

export const POST = authedRoute(async (req, { session }) => {
  const { name } = createBody.parse(await req.json().catch(() => ({})));
  const project = await createProject(session.user.id, name);
  return NextResponse.json({ project: toEditorProjectDTO(project) }, { status: 201 });
});
