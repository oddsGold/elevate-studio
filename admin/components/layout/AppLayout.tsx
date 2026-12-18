"use client";

import Link from "next/link";
import { SidebarProvider, useSidebar } from "@admin/context/SidebarContext";
import AppSidebar from "@admin/components/layout/AppSidebar";
import AppHeader from "@admin/components/layout/AppHeader";
import Backdrop from "@admin/components/layout/Backdrop";
import type { Account } from "@admin/lib/account";

type SwitchesOn = { titles: string[]; canOpen: boolean };

type AppLayoutProps = { account: Account; switchesOn: SwitchesOn; children: React.ReactNode };

function SwitchesBanner({ titles, canOpen }: SwitchesOn) {
  if (titles.length === 0) return null;
  return (
    <div className="border-warning-500 bg-warning-50 text-warning-700 dark:border-warning-500/30 dark:bg-warning-500/15 dark:text-warning-400 mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-3 text-sm md:mb-6">
      <span>Emergency switches on: {titles.join(", ")}.</span>
      {canOpen && (
        <Link href="/system" className="font-medium underline">
          Open System
        </Link>
      )}
    </div>
  );
}

function LayoutContent({ account, switchesOn, children }: AppLayoutProps) {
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
        <div className="mx-auto max-w-(--breakpoint-2xl) p-4 md:p-6">
          <SwitchesBanner {...switchesOn} />
          {children}
        </div>
      </div>
    </div>
  );
}

export default function AppLayout({ account, switchesOn, children }: AppLayoutProps) {
  return (
    <SidebarProvider>
      <LayoutContent account={account} switchesOn={switchesOn}>
        {children}
      </LayoutContent>
    </SidebarProvider>
  );
}
