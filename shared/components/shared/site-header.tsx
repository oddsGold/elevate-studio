"use client";

import Link from "next/link";
import { authClient } from "@/shared/lib/auth-client";

export function SiteHeader() {
  const { data: session, isPending } = authClient.useSession();

  return (
    <header className="border-border border-b">
      <nav className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
        <Link href="/" className="font-semibold">
          ElevateStudio
        </Link>
        <div className="flex items-center gap-4 text-sm">
          <Link href="/pricing">Pricing</Link>
          {isPending ? null : session ? (
            <Link href="/projects">My projects</Link>
          ) : (
            <>
              <Link href="/login">Sign in</Link>
              <Link href="/signup">Sign up</Link>
            </>
          )}
        </div>
      </nav>
    </header>
  );
}
