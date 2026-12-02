import Link from "next/link";

interface BreadcrumbItem {
  title: string;
  href?: string;
}

interface PageBreadcrumbProps {
  breadcrumbs: BreadcrumbItem[];
}

export default function PageBreadcrumb({ breadcrumbs = [] }: PageBreadcrumbProps) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <nav>
        <ol className="flex items-center gap-1.5">
          {breadcrumbs.map((item, index) => {
            const isLast = index === breadcrumbs.length - 1;

            return (
              <li key={index} className="flex items-center gap-1.5">
                {!isLast ? (
                  <Link
                    className="inline-flex items-center gap-1.5 text-sm text-gray-500 dark:text-gray-400"
                    href={item.href ?? "/"}
                  >
                    {item.title}
                    <svg
                      className="stroke-current"
                      width="17"
                      height="16"
                      viewBox="0 0 17 16"
                      fill="none"
                      xmlns="http://www.w3.org/2000/svg"
                    >
                      <path
                        d="M6.0765 12.667L10.2432 8.50033L6.0765 4.33366"
                        strokeWidth="1.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </Link>
                ) : (
                  <span className="text-sm text-gray-800 dark:text-white/90">{item.title}</span>
                )}
              </li>
            );
          })}
        </ol>
      </nav>
    </div>
  );
}
