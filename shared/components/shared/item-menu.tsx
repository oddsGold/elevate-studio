"use client";

import { MoreHorizontal } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { useDismiss } from "@/shared/hooks/use-dismiss";
import { cn } from "@/shared/lib/utils";
import { MenuItem, MenuPanel, MenuSeparator } from "./menu";

type Props = {
  label: string;
  info?: { title: string; value: string };
  onRename: () => void;
  onDelete: () => void;
  className?: string;
};

export function ItemMenu({ label, info, onRename, onDelete, className }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(ref, open, close);

  function pick(action: () => void) {
    setOpen(false);
    action();
  }

  return (
    <div
      ref={ref}
      className={cn("relative flex-none", open ? "flex" : className)}
      onClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "text-muted hover:bg-raised-hover hover:text-foreground rounded-ui flex size-6 items-center justify-center",
          open && "bg-raised-hover",
        )}
      >
        <MoreHorizontal className="size-4" />
      </button>
      {open && (
        <MenuPanel className="top-7 right-0">
          {info && (
            <>
              <div className="flex flex-col px-2 pb-2">
                <span className="text-subtle">{info.title}</span>
                <span>{info.value}</span>
              </div>
              <MenuSeparator />
            </>
          )}
          <MenuItem onSelect={() => pick(onRename)}>Rename</MenuItem>
          <MenuItem danger onSelect={() => pick(onDelete)}>
            Delete
          </MenuItem>
        </MenuPanel>
      )}
    </div>
  );
}
