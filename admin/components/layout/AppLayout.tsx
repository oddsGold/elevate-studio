"use client";

import { SidebarProvider, useSidebar } from "@admin/context/SidebarContext";
import AppSidebar from "@admin/components/layout/AppSidebar";
import AppHeader from "@admin/components/layout/AppHeader";
import Backdrop from "@admin/components/layout/Backdrop";
import type { Account } from "@admin/lib/account";

type AppLayoutProps = { account: Account; children: React.ReactNode };

function LayoutContent({ account, children }: AppLayoutProps) {
  const { isExpanded, isHovered, isMobileOpen } = useSidebar();

  return (
    <div className="min-h-screen xl:flex">
      <div>
        <AppSidebar account={account} />
        <Backdrop />
      </div>
      <div
        className={`flex-1 transition-all duration-300 ease-in-out ${
          isExpanded || isHovered ? "lg:ml-[290px]" : "lg:ml-[90px]"
        } ${isMobileOpen ? "ml-0" : ""}`}
      >
        <AppHeader account={account} />
        <div className="mx-auto max-w-(--breakpoint-2xl) p-4 md:p-6">{children}</div>
      </div>
    </div>
  );
}

export default function AppLayout({ account, children }: AppLayoutProps) {
  return (
    <SidebarProvider>
      <LayoutContent account={account}>{children}</LayoutContent>
    </SidebarProvider>
  );
}
