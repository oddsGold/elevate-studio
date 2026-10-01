"use client";

import { useRouter } from "next/navigation";
import { authClient } from "@/shared/lib/auth-client";

export function SignOutButton() {
  const router = useRouter();

  async function signOut() {
    await authClient.signOut();
    router.replace("/");
    router.refresh();
  }

  return (
    <button
      type="button"
      onClick={signOut}
      className="text-muted text-left text-sm hover:underline"
    >
      Sign out
    </button>
  );
}
