import { countProjects } from "@/server/modules/projects";
import { requireSession } from "@/server/session";
import { AppShell } from "@/shared/components/shared";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();
  const projectCount = await countProjects(session.user.id);

  return (
    <AppShell userName={session.user.name || session.user.email} projectCount={projectCount}>
      {children}
    </AppShell>
  );
}
