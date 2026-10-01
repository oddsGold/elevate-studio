import Link from "next/link";
import { listProjects } from "@/server/modules/projects";
import { getSession } from "@/server/session";
import { AppShell, SiteHeader } from "@/shared/components/shared";
import { ProjectsBrowser } from "@/shared/components/shared/projects/projects-browser";
import { PromptBox } from "@/shared/components/shared/projects/prompt-box";

export default async function HomePage({ searchParams }: PageProps<"/">) {
  const session = await getSession();

  if (session) {
    const { rename } = await searchParams;
    const projects = await listProjects(session.user.id);

    return (
      <AppShell userName={session.user.name || session.user.email} projectCount={projects.length}>
        <main className="flex flex-col gap-6 px-8 py-6">
          <PromptBox />
          <ProjectsBrowser
            projects={projects.map((project) => ({
              id: project.id,
              name: project.name,
              updatedAt: project.updatedAt.toISOString(),
              sizeBytes: Number(project.sizeBytes),
            }))}
            renameId={typeof rename === "string" ? rename : undefined}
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
