"use client";

import { MoreHorizontal, User } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { useDismiss } from "@/shared/hooks/use-dismiss";
import { authClient } from "@/shared/lib/auth-client";
import { MenuItem, MenuPanel, MenuSeparator } from "./menu";

const LINKS = [
  { href: "/usage", label: "Usage" },
  { href: "/storage", label: "Storage" },
  { href: "/billing", label: "Billing" },
  { href: "/settings", label: "Settings" },
];

export function UserMenu({ name, links = true }: { name: string; links?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(ref, open, close);

  function go(href: string) {
    setOpen(false);
    router.push(href);
  }

  async function signOut() {
    setOpen(false);
    await authClient.signOut();
    router.replace("/");
    router.refresh();
  }

  return (
    <div ref={ref} className="relative flex h-8 items-center gap-2 px-2">
      <div className="bg-raised-hover flex size-6 flex-none items-center justify-center rounded-full">
        <User className="text-muted size-4" />
      </div>
      <span className="flex-1 truncate">{name}</span>
      <button
        type="button"
        aria-label="Account menu"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="text-muted hover:bg-raised-hover hover:text-foreground rounded-ui flex size-6 flex-none items-center justify-center"
      >
        <MoreHorizontal className="size-4" />
      </button>
      {open && (
        <MenuPanel className="bottom-9 left-2">
          {links && (
            <>
              {LINKS.map((link) => (
                <MenuItem key={link.href} onSelect={() => go(link.href)}>
                  {link.label}
                </MenuItem>
              ))}
              <div className="mt-2">
                <MenuSeparator />
              </div>
            </>
          )}
          <MenuItem onSelect={signOut}>Sign out</MenuItem>
        </MenuPanel>
      )}
    </div>
  );
}
