import Link from "next/link";
import { SignOutButton } from "./sign-out-button";

const NAV = [
  { href: "/", label: "Home" },
  { href: "/projects", label: "Projects" },
  { href: "/usage", label: "Usage" },
  { href: "/storage", label: "Storage" },
  { href: "/billing", label: "Billing" },
  { href: "/settings", label: "Settings" },
];

export function AppShell({ email, children }: { email: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen">
      <aside className="border-border w-56 border-r px-4 py-6">
        <div className="mb-6 truncate text-sm font-semibold">{email}</div>
        <nav className="flex flex-col gap-2 text-sm">
          {NAV.map((item) => (
            <Link key={item.href} href={item.href}>
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="mt-6">
          <SignOutButton />
        </div>
      </aside>
      <div className="flex-1">{children}</div>
    </div>
  );
}
