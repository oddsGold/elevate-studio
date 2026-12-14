import Link from "next/link";

export const USER_TABS = [
  { key: "overview", label: "Overview" },
  { key: "sessions", label: "Sessions" },
  { key: "usage", label: "Usage" },
  { key: "payments", label: "Payments" },
  { key: "storage", label: "Storage" },
  { key: "processing", label: "Processing" },
  { key: "notes", label: "Notes" },
  { key: "activity", label: "Activity" },
] as const;

export type UserTab = (typeof USER_TABS)[number]["key"];

export function userTabOf(value: string | string[] | undefined): UserTab {
  const tab = Array.isArray(value) ? value[0] : value;
  return USER_TABS.find((item) => item.key === tab)?.key ?? "overview";
}

export default function UserTabs({
  userId,
  active,
  hidden = [],
}: {
  userId: string;
  active: UserTab;
  hidden?: UserTab[];
}) {
  return (
    <nav className="flex [scrollbar-width:none] gap-1 overflow-x-auto shadow-[inset_0_-1px_0_var(--color-gray-200)] dark:shadow-[inset_0_-1px_0_var(--color-gray-800)]">
      {USER_TABS.filter((tab) => !hidden.includes(tab.key)).map((tab) => (
        <Link
          key={tab.key}
          href={tab.key === "overview" ? `/users/${userId}` : `/users/${userId}?tab=${tab.key}`}
          className={`text-theme-sm border-b-2 px-4 py-2.5 font-medium whitespace-nowrap ${
            tab.key === active
              ? "border-brand-500 text-brand-500"
              : "border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white/90"
          }`}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
