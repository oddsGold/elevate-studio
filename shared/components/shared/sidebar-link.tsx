"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/shared/lib/utils";

type Props = {
  href: string;
  icon: React.ReactNode;
  count?: number;
  children: React.ReactNode;
};

export function SidebarLink({ href, icon, count, children }: Props) {
  const active = usePathname() === href;

  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "hover:bg-raised hover:text-foreground rounded-ui flex h-8 items-center gap-2 px-2",
        active ? "bg-raised text-foreground" : "text-muted",
      )}
    >
      <span className="flex flex-none">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {count !== undefined && <span className="text-subtle">{count}</span>}
    </Link>
  );
}
