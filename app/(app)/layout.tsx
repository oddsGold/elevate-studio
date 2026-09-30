import Link from "next/link";
import { requireSession } from "@/server/session";

const NAV = [
  { href: "/projects", label: "Projects" },
  { href: "/usage", label: "Usage" },
  { href: "/storage", label: "Storage" },
  { href: "/billing", label: "Billing" },
  { href: "/settings", label: "Settings" },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();

  return (
    <div className="flex min-h-screen">
      <aside className="border-border w-56 border-r px-4 py-6">
        <div className="mb-6 truncate text-sm font-semibold">{session.user.email}</div>
        <nav className="flex flex-col gap-2 text-sm">
          {NAV.map((item) => (
            <Link key={item.href} href={item.href}>
              {item.label}
            </Link>
          ))}
        </nav>
      </aside>
      <div className="flex-1">{children}</div>
    </div>
  );
}
