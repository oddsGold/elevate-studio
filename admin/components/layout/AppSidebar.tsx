"use client";

import { useCallback, useState } from "react";
import { usePathname } from "next/navigation";
import { useSidebar } from "@admin/context/SidebarContext";
import { navItems } from "@admin/components/layout/navigation";
import { SidebarItem } from "@admin/components/layout/SidebarItem";
import Logo from "@admin/components/layout/Logo";
import type { Account } from "@admin/lib/account";

export default function AppSidebar({ account }: { account: Account }) {
  const { isExpanded, isMobileOpen, isHovered, setIsHovered } = useSidebar();
  const pathname = usePathname();
  const items = navItems.filter(
    ({ access }) =>
      !access || (access === "owner" ? account.owner : account.permissions.includes(access)),
  );

  const isActive = useCallback(
    (path: string) => (path === "/" ? pathname === "/" : pathname.startsWith(path)),
    [pathname],
  );

  const [openSubmenu, setOpenSubmenu] = useState<number | null>(() => {
    const index = items.findIndex((nav) => nav.subItems?.some((sub) => isActive(sub.path)));
    return index === -1 ? null : index;
  });

  const handleSubmenuToggle = (index: number) => {
    setOpenSubmenu((prev) => (prev === index ? null : index));
  };

  return (
    <aside
      className={`fixed top-0 left-0 z-50 mt-16 flex h-screen flex-col border-r border-gray-200 bg-white px-5 text-gray-900 transition-all duration-300 ease-in-out lg:mt-0 dark:border-gray-800 dark:bg-gray-900 ${
        isExpanded || isMobileOpen || isHovered ? "w-[290px]" : "w-[90px]"
      } ${isMobileOpen ? "translate-x-0" : "-translate-x-full"} lg:translate-x-0`}
      onMouseEnter={() => !isExpanded && setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <Logo isExpanded={isExpanded} isHovered={isHovered} isMobileOpen={isMobileOpen} />

      <div className="no-scrollbar flex flex-1 flex-col overflow-y-auto duration-300 ease-linear">
        <nav className="mb-6">
          <ul className="flex flex-col gap-4">
            {items.map((nav, index) => (
              <SidebarItem
                key={nav.name}
                nav={nav}
                index={index}
                isExpanded={isExpanded}
                isHovered={isHovered}
                isMobileOpen={isMobileOpen}
                openSubmenu={openSubmenu}
                handleSubmenuToggle={handleSubmenuToggle}
                isActive={isActive}
              />
            ))}
          </ul>
        </nav>
      </div>
    </aside>
  );
}
