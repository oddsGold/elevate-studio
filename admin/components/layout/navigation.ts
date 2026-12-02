import { LayoutDashboard, Users, type LucideIcon } from "lucide-react";

export interface NavSubItem {
  name: string;
  path: string;
}

export interface NavItem {
  name: string;
  icon: LucideIcon;
  path?: string;
  subItems?: NavSubItem[];
}

export const navItems: NavItem[] = [
  { name: "Dashboard", icon: LayoutDashboard, path: "/" },
  { name: "Users", icon: Users, path: "/users" },
];
