import { House } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { FolderItem } from "@/shared/lib/folder-tree";
import { FolderTree } from "./folder-tree";
import { NewProjectButton } from "./new-project-button";
import { SidebarLink } from "./sidebar-link";
import { UserMenu } from "./user-menu";

type Props = {
  userName: string;
  projectCount: number;
  folders: FolderItem[];
  serviceAccount?: boolean;
  children: React.ReactNode;
};

export function AppShell({ userName, projectCount, folders, serviceAccount, children }: Props) {
  return (
    <div className="bg-background text-ui flex h-screen min-w-[1024px]">
      <aside className="bg-panel border-border flex w-60 flex-none flex-col gap-4 border-r px-2 py-4">
        <Link href="/" className="flex h-10 items-center px-2">
          <Image src="/logo.svg" alt="Elevate Studio" width={175} height={24} priority />
        </Link>

        {!serviceAccount && <NewProjectButton />}

        <nav>
          <SidebarLink href="/" icon={<House className="size-4" />}>
            Home
          </SidebarLink>
        </nav>

        <div className="-mx-2 min-h-0 flex-1 overflow-y-auto px-2">
          {!serviceAccount && <FolderTree folders={folders} totalProjects={projectCount} />}
        </div>

        <UserMenu name={userName} links={!serviceAccount} />
      </aside>

      <div className="min-w-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}
