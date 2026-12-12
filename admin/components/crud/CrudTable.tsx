import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { crudHref, type CrudColumn } from "@admin/components/crud/types";

function SortLink({
  column,
  sort,
  path,
  params,
  defaultSort,
}: {
  column: CrudColumn & { sort: string };
  sort: string;
  path: string;
  params: URLSearchParams;
  defaultSort: string;
}) {
  const active = sort.replace(/^-/, "") === column.sort;
  const descending = sort.startsWith("-");
  const next = active && descending ? column.sort : `-${column.sort}`;
  const Icon = !active ? ArrowUpDown : descending ? ArrowDown : ArrowUp;
  return (
    <Link
      href={crudHref(path, params, { sort: next === defaultSort ? null : next, page: null })}
      className={`inline-flex items-center gap-1 hover:text-gray-800 dark:hover:text-white/90 ${
        active ? "text-gray-800 dark:text-white/90" : ""
      }`}
    >
      {column.label}
      <Icon className="h-3.5 w-3.5" />
    </Link>
  );
}

export default function CrudTable({
  columns,
  sort,
  defaultSort,
  path,
  params,
  empty = "Nothing found.",
  children,
}: {
  columns: CrudColumn[];
  sort: string;
  defaultSort: string;
  path: string;
  params: URLSearchParams;
  empty?: string;
  children: ReactNode;
}) {
  const hasRows = Array.isArray(children) ? children.length > 0 : Boolean(children);
  return (
    <div className="max-w-full overflow-x-auto">
      <table className="w-full min-w-[960px]">
        <thead className="border-y border-gray-100 dark:border-gray-800">
          <tr>
            {columns.map((column) => (
              <th
                key={column.label}
                className={`text-theme-xs px-5 py-3 text-start font-medium whitespace-nowrap text-gray-500 dark:text-gray-400 ${
                  column.className ?? ""
                }`}
              >
                {column.sort ? (
                  <SortLink
                    column={{ ...column, sort: column.sort }}
                    sort={sort}
                    path={path}
                    params={params}
                    defaultSort={defaultSort}
                  />
                ) : (
                  column.label
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
          {hasRows ? (
            children
          ) : (
            <tr>
              <td colSpan={columns.length} className="px-5 py-12 text-center text-sm text-gray-500">
                {empty}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
