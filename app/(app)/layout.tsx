import { requireSession } from "@/server/session";
import { AppShell } from "@/shared/components/shared";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();

  return <AppShell email={session.user.email}>{children}</AppShell>;
}
