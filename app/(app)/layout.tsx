import { listFolders } from "@/server/modules/folders";
import { countProjects } from "@/server/modules/projects";
import { requireSession } from "@/server/session";
import { AppShell } from "@/shared/components/shared";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();
  const [projectCount, folders] = await Promise.all([
    countProjects(session.user.id),
    listFolders(session.user.id),
  ]);

  return (
    <AppShell
      userName={session.user.name || session.user.email}
      projectCount={projectCount}
      folders={folders}
    >
      {children}
    </AppShell>
  );
}
