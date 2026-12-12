import Link from "next/link";
import { crudHref, pageItems } from "@admin/components/crud/types";

const buttonClass =
  "flex h-10 items-center justify-center rounded-lg border border-gray-300 bg-white px-3.5 text-sm text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400 dark:hover:bg-white/[0.03]";
const disabledClass = `${buttonClass} pointer-events-none opacity-50`;

export default function CrudPagination({
  path,
  params,
  page,
  pages,
  pageSize,
  total,
  shown,
}: {
  path: string;
  params: URLSearchParams;
  page: number;
  pages: number;
  pageSize: number;
  total: number;
  shown: number;
}) {
  const href = (target: number) =>
    crudHref(path, params, { page: target > 1 ? String(target) : null });
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = total === 0 ? 0 : first + shown - 1;

  return (
    <div className="flex flex-col gap-4 px-5 py-4 xl:flex-row xl:items-center xl:justify-between">
      <p className="text-sm text-gray-500 dark:text-gray-400">
        Showing {first}–{last} of {total}
      </p>
      {pages > 1 && (
        <nav className="flex items-center gap-2">
          <Link href={href(page - 1)} className={page > 1 ? buttonClass : disabledClass}>
            Previous
          </Link>
          {pageItems(page, pages).map((item, index) =>
            item === "..." ? (
              <span key={`gap-${index}`} className="w-10 text-center text-sm text-gray-400">
                …
              </span>
            ) : (
              <Link
                key={item}
                href={href(item)}
                aria-current={item === page ? "page" : undefined}
                className={`flex h-10 w-10 items-center justify-center rounded-lg text-sm font-medium ${
                  item === page
                    ? "bg-brand-500 text-white"
                    : "hover:text-brand-500 text-gray-700 hover:bg-blue-100 dark:text-gray-400 dark:hover:bg-white/[0.03]"
                }`}
              >
                {item}
              </Link>
            ),
          )}
          <Link href={href(page + 1)} className={page < pages ? buttonClass : disabledClass}>
            Next
          </Link>
        </nav>
      )}
    </div>
  );
}
