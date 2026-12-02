"use client";

import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { useSidebar } from "@admin/context/SidebarContext";
import type { NavItem } from "@admin/components/layout/navigation";

interface SidebarItemProps {
  nav: NavItem;
  index: number;
  isExpanded: boolean;
  isHovered: boolean;
  isMobileOpen: boolean;
  openSubmenu: number | null;
  handleSubmenuToggle: (index: number) => void;
  isActive: (path: string) => boolean;
}

export function SidebarItem({
  nav,
  index,
  isExpanded,
  isHovered,
  isMobileOpen,
  openSubmenu,
  handleSubmenuToggle,
  isActive,
}: SidebarItemProps) {
  const { closeMobileSidebar } = useSidebar();
  const showContent = isExpanded || isHovered || isMobileOpen;
  const isSubmenuOpen = openSubmenu === index;
  const Icon = nav.icon;
  const alignment = showContent ? "lg:justify-start" : "lg:justify-center";

  return (
    <li>
      {nav.subItems ? (
        <button
          type="button"
          onClick={() => handleSubmenuToggle(index)}
          className={`menu-item group ${
            isSubmenuOpen ? "menu-item-active" : "menu-item-inactive"
          } ${alignment}`}
        >
          <span
            className={`menu-item-icon-size ${
              isSubmenuOpen ? "menu-item-icon-active" : "menu-item-icon-inactive"
            }`}
          >
            <Icon />
          </span>
          {showContent && <span className="menu-item-text">{nav.name}</span>}
          {showContent && (
            <ChevronDown
              className={`ml-auto h-5 w-5 transition-transform duration-200 ${
                isSubmenuOpen ? "text-brand-500 rotate-180" : ""
              }`}
            />
          )}
        </button>
      ) : (
        nav.path && (
          <Link
            href={nav.path}
            onClick={closeMobileSidebar}
            className={`menu-item group ${
              isActive(nav.path) ? "menu-item-active" : "menu-item-inactive"
            } ${alignment}`}
          >
            <span
              className={`menu-item-icon-size ${
                isActive(nav.path) ? "menu-item-icon-active" : "menu-item-icon-inactive"
              }`}
            >
              <Icon />
            </span>
            {showContent && <span className="menu-item-text">{nav.name}</span>}
          </Link>
        )
      )}

      {nav.subItems && showContent && (
        <div
          className={`grid transition-all duration-300 ${
            isSubmenuOpen ? "mt-2 grid-rows-[1fr]" : "grid-rows-[0fr]"
          }`}
        >
          <ul className="ml-9 space-y-1 overflow-hidden">
            {nav.subItems.map((subItem) => (
              <li key={subItem.path}>
                <Link
                  href={subItem.path}
                  onClick={closeMobileSidebar}
                  className={`menu-dropdown-item font-normal ${
                    isActive(subItem.path)
                      ? "menu-dropdown-item-active"
                      : "menu-dropdown-item-inactive"
                  }`}
                >
                  {subItem.name}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}
