"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useRef, useState, useTransition } from "react";
import { createProjectAction } from "@/app/actions/projects";
import { useDismiss } from "@/shared/hooks/use-dismiss";
import { editorUrl } from "@/shared/lib/editor-url";
import { MenuItem, MenuPanel } from "./menu";

const ERROR_LINKS: Record<string, { href: string; label: string }> = {
  PAYMENT_OVERDUE: { href: "/billing", label: "Change your card" },
  USAGE_LIMIT_REACHED: { href: "/usage", label: "See usage" },
  SUBSCRIPTION_REQUIRED: { href: "/pricing", label: "Choose a plan" },
};

type CreateError = { message: string; code?: string };

export function NewProjectButton() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const folderId = pathname === "/" ? searchParams.get("folder") : null;
  const [menuOpen, setMenuOpen] = useState(false);
  const [error, setError] = useState<CreateError | null>(null);
  const [pending, startTransition] = useTransition();
  const ref = useRef<HTMLDivElement>(null);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  useDismiss(ref, menuOpen, closeMenu);

  function createBlank() {
    setMenuOpen(false);
    setError(null);
    startTransition(async () => {
      const result = await createProjectAction(folderId);
      if (!result.ok) return setError({ message: result.error, code: result.code });
      window.location.assign(editorUrl(result.data));
    });
  }

  return (
    <div ref={ref} className="relative flex flex-col gap-1 px-2">
      <div className="flex gap-1">
        <button
          type="button"
          onClick={createBlank}
          disabled={pending}
          className="bg-brand hover:bg-brand-hover font-strong text-ui-lg rounded-ui h-8 flex-1 px-4 text-white disabled:opacity-60"
        >
          New project
        </button>
        <button
          type="button"
          aria-label="More ways to create a project"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((open) => !open)}
          className="bg-raised hover:bg-raised-hover rounded-ui flex size-8 flex-none items-center justify-center"
        >
          <ChevronDown className="size-4" />
        </button>
      </div>
      {menuOpen && (
        <MenuPanel className="top-9 left-2">
          <MenuItem onSelect={createBlank}>Blank project</MenuItem>
          <MenuItem disabled>From template…</MenuItem>
          <MenuItem disabled>Import media…</MenuItem>
        </MenuPanel>
      )}
      {error && <CreateErrorText error={error} />}
    </div>
  );
}

function CreateErrorText({ error }: { error: CreateError }) {
  const link = error.code ? ERROR_LINKS[error.code] : undefined;
  return (
    <p role="alert" className="text-danger-text px-1">
      {error.message}
      {link && (
        <>
          {". "}
          <Link href={link.href} className="underline">
            {link.label}
          </Link>
        </>
      )}
    </p>
  );
}
