import { listFolders } from "@/server/modules/folders";
import { countProjects } from "@/server/modules/projects";
import { requireUser } from "@/server/session";
import { AppShell } from "@/shared/components/shared";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireUser();
  const [projectCount, folders] = await Promise.all([
    countProjects(viewer.userId),
    listFolders(viewer.userId),
  ]);

  return (
    <AppShell userName={viewer.name || viewer.email} projectCount={projectCount} folders={folders}>
      {children}
    </AppShell>
  );
}
