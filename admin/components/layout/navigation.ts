import {
  Cpu,
  FolderOpen,
  History,
  KeyRound,
  LayoutDashboard,
  Power,
  ShieldCheck,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { Permission } from "@/server/modules/admins/permissions";

export interface NavSubItem {
  name: string;
  path: string;
}

export interface NavItem {
  name: string;
  icon: LucideIcon;
  path?: string;
  access?: Permission | "owner";
  subItems?: NavSubItem[];
}

export const navItems: NavItem[] = [
  { name: "Dashboard", icon: LayoutDashboard, path: "/" },
  { name: "Users", icon: Users, path: "/users", access: "users.view" },
  { name: "Projects", icon: FolderOpen, path: "/projects", access: "projects.view" },
  { name: "Processing", icon: Cpu, path: "/processing", access: "processing.view" },
  { name: "Admins", icon: ShieldCheck, path: "/admins", access: "owner" },
  { name: "Roles", icon: KeyRound, path: "/roles", access: "owner" },
  { name: "Activity", icon: History, path: "/activity", access: "audit.view" },
  { name: "System", icon: Power, path: "/system", access: "system.switches" },
];
