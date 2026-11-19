import { cookies } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ApiError } from "@/server/http/errors";
import { signAssetLink } from "@/server/modules/assets";
import { mustChoosePlan } from "@/server/modules/billing/account";
import { listFolders, requireOwnedFolder } from "@/server/modules/folders";
import {
  ALL_PROJECTS_LIMIT,
  countProjects,
  listAllProjects,
  listProjects,
} from "@/server/modules/projects";
import { getSession } from "@/server/session";
import type { Viewer } from "@/server/viewer";
import { AppShell, SiteHeader } from "@/shared/components/shared";
import { ProjectsBrowser } from "@/shared/components/shared/projects/projects-browser";
import { PromptBox } from "@/shared/components/shared/projects/prompt-box";
import type { ProjectSummary } from "@/shared/components/shared/projects/types";
import { parseProjectsView, PROJECTS_VIEW_COOKIE } from "@/shared/components/shared/projects/view";

type ListedProject = Awaited<ReturnType<typeof listProjects>>[number] & { ownerEmail?: string };

async function summarize(project: ListedProject): Promise<ProjectSummary> {
  return {
    id: project.id,
    name: project.name,
    updatedAt: project.updatedAt.toISOString(),
    sizeBytes: Number(project.sizeBytes),
    durationMs: project.durationMs,
    clipCount: project.clipCount,
    coverUrl: project.coverKey ? await signAssetLink(project.coverKey) : null,
    ownerEmail: project.ownerEmail,
  };
}

async function ServiceAccountHome({ viewer, query }: { viewer: Viewer; query: string }) {
  const [projects, cookieStore] = await Promise.all([listAllProjects(query), cookies()]);
  const summaries = await Promise.all(projects.map(summarize));

  return (
    <AppShell userName={viewer.name} projectCount={0} folders={[]} serviceAccount>
      <main className="flex flex-col gap-6 px-8 py-6">
        <ProjectsBrowser
          projects={summaries}
          folder={null}
          folders={[]}
          initialView={parseProjectsView(cookieStore.get(PROJECTS_VIEW_COOKIE)?.value)}
          serviceAccount={{ query, truncated: projects.length === ALL_PROJECTS_LIMIT }}
        />
      </main>
    </AppShell>
  );
}

export default async function HomePage({ searchParams }: PageProps<"/">) {
  const session = await getSession();

  if (session?.serviceAccount) {
    const { q } = await searchParams;
    return <ServiceAccountHome viewer={session} query={typeof q === "string" ? q.trim() : ""} />;
  }

  if (session) {
    const userId = session.userId;
    if (await mustChoosePlan(userId)) redirect("/pricing?start=1");
    const { rename, folder: folderParam } = await searchParams;
    const folderId = typeof folderParam === "string" ? folderParam : undefined;
    const folder = folderId
      ? await requireOwnedFolder(userId, folderId).catch((err) => {
          if (err instanceof ApiError && err.status === 404) notFound();
          throw err;
        })
      : null;
    const [projects, projectCount, folders, cookieStore] = await Promise.all([
      listProjects(userId, folder?.id),
      countProjects(userId),
      listFolders(userId),
      cookies(),
    ]);

    const summaries = await Promise.all(projects.map(summarize));

    return (
      <AppShell
        userName={session.name || session.email}
        projectCount={projectCount}
        folders={folders}
      >
        <main className="flex flex-col gap-6 px-8 py-6">
          <PromptBox />
          <ProjectsBrowser
            projects={summaries}
            folder={folder && { id: folder.id, name: folder.name }}
            folders={folders}
            renameId={typeof rename === "string" ? rename : undefined}
            initialView={parseProjectsView(cookieStore.get(PROJECTS_VIEW_COOKIE)?.value)}
          />
        </main>
      </AppShell>
    );
  }

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-5xl px-6 py-24">
        <h1 className="text-4xl font-semibold">ElevateStudio</h1>
        <p className="text-muted mt-4 max-w-xl">
          Upload a video, pick an editing style, get a finished edit in minutes.
        </p>
        <div className="mt-8 flex gap-4">
          <Link href="/signup" className="bg-foreground text-background rounded-md px-4 py-2">
            Sign up
          </Link>
          <Link href="/login" className="border-border rounded-md border px-4 py-2">
            Sign in
          </Link>
        </div>
      </main>
    </>
  );
}
