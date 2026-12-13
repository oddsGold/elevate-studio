import { Fragment, type ReactNode } from "react";

export function Fields({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[180px_1fr]">
      {items.map(([label, value]) => (
        <Fragment key={label}>
          <dt className="text-theme-sm text-gray-500 dark:text-gray-400">{label}</dt>
          <dd className="text-theme-sm break-words text-gray-800 dark:text-white/90">
            {value ?? "—"}
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}

export function SimpleTable({
  columns,
  empty,
  compact = false,
  children,
}: {
  columns: string[];
  empty: string;
  compact?: boolean;
  children: ReactNode;
}) {
  const hasRows = Array.isArray(children) ? children.length > 0 : Boolean(children);
  return (
    <div className="max-w-full overflow-x-auto">
      <table className={`w-full ${compact ? "" : "min-w-[640px]"}`}>
        <thead className="border-b border-gray-100 dark:border-gray-800">
          <tr>
            {columns.map((column) => (
              <th
                key={column}
                className="text-theme-xs px-4 py-3 text-start font-medium whitespace-nowrap text-gray-500 dark:text-gray-400"
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
          {hasRows ? (
            children
          ) : (
            <tr>
              <td colSpan={columns.length} className="px-4 py-8 text-center text-sm text-gray-500">
                {empty}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function Cell({ children, muted = false }: { children: ReactNode; muted?: boolean }) {
  return (
    <td
      className={`text-theme-sm px-4 py-3 align-top ${
        muted ? "text-gray-500 dark:text-gray-400" : "text-gray-800 dark:text-white/90"
      }`}
    >
      {children}
    </td>
  );
}

export function Note({ children }: { children: ReactNode }) {
  return <p className="text-theme-sm text-gray-500 dark:text-gray-400">{children}</p>;
}
