import type { Metadata } from "next";
import { listSwitches } from "@/server/modules/system";
import PageBreadcrumb from "@admin/components/common/PageBreadCrumb";
import SwitchList from "@admin/components/system/SwitchList";
import { formatDateTime } from "@admin/components/users/format";
import { requireAdmin } from "@admin/server/session";

export const metadata: Metadata = { title: "System" };

export default async function SystemPage() {
  await requireAdmin("system.switches");
  const switches = await listSwitches();

  return (
    <>
      <PageBreadcrumb breadcrumbs={[{ title: "Dashboard", href: "/" }, { title: "System" }]} />
      <SwitchList
        switches={switches.map((item) => ({
          key: item.key,
          on: item.on,
          since: item.on
            ? formatDateTime(item.onAt)
            : item.offAt
              ? formatDateTime(item.offAt)
              : null,
          changedBy: item.changedBy,
          note: item.note,
        }))}
      />
    </>
  );
}
