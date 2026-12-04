"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, LogOut } from "lucide-react";
import { Dropdown } from "@admin/components/ui/dropdown/Dropdown";
import { authClient } from "@admin/lib/auth-client";
import type { Account } from "@admin/lib/account";

export default function UserDropdown({ account }: { account: Account }) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const name = account.name.trim();
  const label = name || account.email;

  const signOut = async () => {
    setSigningOut(true);
    await authClient.signOut();
    router.replace("/sign-in");
    router.refresh();
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="dropdown-toggle flex items-center gap-2 text-gray-700 dark:text-gray-400"
      >
        <span className="bg-brand-500 flex h-11 w-11 items-center justify-center rounded-full text-sm font-semibold text-white">
          {label.charAt(0).toUpperCase()}
        </span>
        {name && (
          <span className="text-theme-sm block max-w-[160px] truncate font-medium">{name}</span>
        )}
        <ChevronDown
          className={`h-4 w-4 transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`}
        />
      </button>

      <Dropdown
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        className="shadow-theme-lg absolute right-0 mt-[17px] flex w-[260px] flex-col rounded-2xl border border-gray-200 bg-white p-3 dark:border-gray-800 dark:bg-gray-900"
      >
        <div className="border-b border-gray-200 pb-3 dark:border-gray-800">
          {name && (
            <span className="text-theme-sm block font-medium text-gray-700 dark:text-gray-400">
              {name}
            </span>
          )}
          <span className="text-theme-xs mt-0.5 block truncate text-gray-500 dark:text-gray-400">
            {account.email}
          </span>
          {account.root && (
            <span className="text-theme-xs mt-2 inline-block rounded-full bg-gray-100 px-2 py-0.5 text-gray-600 dark:bg-white/5 dark:text-gray-300">
              All permissions
            </span>
          )}
        </div>
        <button
          type="button"
          disabled={signingOut}
          onClick={signOut}
          className="group text-theme-sm mt-3 flex items-center gap-3 rounded-lg px-3 py-2 font-medium text-gray-700 hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-white/5 dark:hover:text-gray-300"
        >
          <LogOut className="h-5 w-5 text-gray-500 group-hover:text-gray-700 dark:text-gray-400 dark:group-hover:text-gray-300" />
          {signingOut ? "Signing out..." : "Sign out"}
        </button>
      </Dropdown>
    </div>
  );
}
