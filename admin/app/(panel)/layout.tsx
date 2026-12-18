import { listSwitches } from "@/server/modules/system";
import { SWITCH_INFO } from "@/server/modules/system/catalog";
import AppLayout from "@admin/components/layout/AppLayout";
import { can, requireAdmin } from "@admin/server/session";

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdmin();
  const switches = await listSwitches();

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
      switchesOn={{
        titles: switches.filter((item) => item.on).map((item) => SWITCH_INFO[item.key].title),
        canOpen: can(admin, "system.switches"),
      }}
    >
      {children}
    </AppLayout>
  );
}
