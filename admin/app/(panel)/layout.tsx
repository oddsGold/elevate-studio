import AppLayout from "@admin/components/layout/AppLayout";
import { requireAdmin } from "@admin/server/session";

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdmin();

  return (
    <AppLayout
      account={{
        name: admin.name,
        email: admin.email,
        root: admin.root,
        roleName: admin.roleName,
        owner: admin.owner,
        permissions: admin.permissions,
      }}
    >
      {children}
    </AppLayout>
  );
}
