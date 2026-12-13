import Skeleton from "@admin/components/ui/skeleton/Skeleton";

const CELL_WIDTHS = ["w-3/4", "w-1/2", "w-2/3", "w-5/12", "w-7/12", "w-1/3"];

function Card({ className = "", children }: { className?: string; children: React.ReactNode }) {
  return (
    <div
      className={`rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03] ${className}`}
    >
      {children}
    </div>
  );
}

function Status({ children }: { children: React.ReactNode }) {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">Loading...</span>
      {children}
    </div>
  );
}

export function BreadcrumbSkeleton() {
  return (
    <div className="mb-6 flex items-center gap-2">
      <Skeleton className="h-4 w-20" />
      <Skeleton className="h-4 w-24" />
    </div>
  );
}

export function TableSkeleton({
  rows = 8,
  columns = 5,
  bare = false,
}: {
  rows?: number;
  columns?: number;
  bare?: boolean;
}) {
  const table = (
    <table className="min-w-full border-collapse">
      <thead>
        <tr className="border-b border-gray-100 dark:border-white/[0.05]">
          {Array.from({ length: columns }, (_, column) => (
            <th key={column} className="px-5 py-4 text-left">
              <Skeleton className="h-3 w-16" />
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {Array.from({ length: rows }, (_, row) => (
          <tr key={row} className="border-b border-gray-100 last:border-0 dark:border-white/[0.05]">
            {Array.from({ length: columns }, (_, column) => (
              <td key={column} className="px-5 py-5">
                <Skeleton
                  className={`h-3 bg-gray-100 dark:bg-white/[0.05] ${CELL_WIDTHS[(row + column) % CELL_WIDTHS.length]}`}
                />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
  if (bare) return table;
  return (
    <div className="overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]">
      {table}
    </div>
  );
}

function IntroSkeleton({ button = false }: { button?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <Skeleton className="h-3 w-72 max-w-full" />
      {button && <Skeleton className="h-10 w-28 rounded-lg" />}
    </div>
  );
}

export function UsersListSkeleton() {
  return (
    <Status>
      <BreadcrumbSkeleton />
      <Card>
        <div className="space-y-4 px-5 pt-5">
          <div className="flex justify-end gap-3">
            <Skeleton className="h-10 w-24 rounded-lg" />
            <Skeleton className="h-10 w-32 rounded-lg" />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Skeleton className="h-9 w-36 rounded-lg" />
            <Skeleton className="h-10 w-full max-w-xs rounded-lg" />
          </div>
        </div>
        <div className="mt-4 border-t border-gray-100 dark:border-white/[0.05]">
          <TableSkeleton columns={8} bare />
        </div>
      </Card>
    </Status>
  );
}

export function ActivitySkeleton() {
  return (
    <Status>
      <BreadcrumbSkeleton />
      <div className="space-y-4">
        <IntroSkeleton />
        <Card className="p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {Array.from({ length: 5 }, (_, index) => (
              <div key={index}>
                <Skeleton className="h-3 w-14" />
                <Skeleton className="mt-2 h-10 w-full rounded-lg" />
              </div>
            ))}
          </div>
          <div className="mt-3 flex justify-end gap-3">
            <Skeleton className="h-10 w-16 rounded-lg" />
            <Skeleton className="h-10 w-20 rounded-lg" />
          </div>
        </Card>
        <TableSkeleton columns={6} />
      </div>
    </Status>
  );
}

export function TeamListSkeleton({ columns }: { columns: number }) {
  return (
    <Status>
      <BreadcrumbSkeleton />
      <div className="space-y-4">
        <IntroSkeleton button />
        <TableSkeleton columns={columns} rows={3} />
      </div>
    </Status>
  );
}

function ChartCardSkeleton() {
  return (
    <Card className="p-5 md:p-6">
      <Skeleton className="h-5 w-40" />
      <Skeleton className="mt-2 h-3 w-56" />
      <Skeleton className="mt-6 h-56 w-full rounded-xl bg-gray-100 dark:bg-white/[0.04]" />
    </Card>
  );
}

export function DashboardSkeleton() {
  return (
    <Status>
      <div className="mb-6">
        <Skeleton className="h-4 w-24" />
      </div>
      <div className="space-y-4 md:space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:gap-6 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <Card key={index} className="p-5 md:p-6">
              <Skeleton className="h-12 w-12 rounded-xl" />
              <Skeleton className="mt-5 h-4 w-24" />
              <Skeleton className="mt-3 h-7 w-20" />
              <Skeleton className="mt-4 h-3 w-full" />
              <Skeleton className="mt-2 h-3 w-2/3" />
            </Card>
          ))}
        </div>
        <div className="flex items-center justify-between gap-3">
          <Skeleton className="h-3 w-36" />
          <Skeleton className="h-10 w-40 rounded-lg" />
        </div>
        <div className="grid grid-cols-1 gap-4 md:gap-6 xl:grid-cols-2">
          {Array.from({ length: 4 }, (_, index) => (
            <ChartCardSkeleton key={index} />
          ))}
        </div>
      </div>
    </Status>
  );
}

function FieldsCardSkeleton({ rows }: { rows: number }) {
  return (
    <Card>
      <div className="px-6 py-5">
        <Skeleton className="h-5 w-32" />
      </div>
      <div className="space-y-4 border-t border-gray-100 p-4 sm:p-6 dark:border-gray-800">
        {Array.from({ length: rows }, (_, row) => (
          <div key={row} className="flex items-center gap-6">
            <Skeleton className="h-3 w-24 shrink-0" />
            <Skeleton className={`h-3 ${CELL_WIDTHS[row % CELL_WIDTHS.length]}`} />
          </div>
        ))}
      </div>
    </Card>
  );
}

export function UserCardSkeleton() {
  return (
    <Status>
      <BreadcrumbSkeleton />
      <div className="space-y-6">
        <Card className="p-5 md:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <Skeleton className="h-6 w-64" />
              <Skeleton className="mt-3 h-3 w-96 max-w-full" />
            </div>
            <Skeleton className="h-6 w-36 rounded-full" />
          </div>
        </Card>
        <div className="flex gap-6 border-b border-gray-200 pb-3 dark:border-gray-800">
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} className="h-4 w-16" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <FieldsCardSkeleton rows={7} />
          <FieldsCardSkeleton rows={7} />
          <FieldsCardSkeleton rows={2} />
          <FieldsCardSkeleton rows={3} />
        </div>
      </div>
    </Status>
  );
}

export function FormPageSkeleton() {
  return (
    <Status>
      <BreadcrumbSkeleton />
      <div className="space-y-6">
        <Card className="p-5 md:p-6">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="mt-2 h-3 w-80 max-w-full" />
          <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
            {Array.from({ length: 2 }, (_, index) => (
              <div key={index}>
                <Skeleton className="h-3 w-20" />
                <Skeleton className="mt-2 h-11 w-full rounded-lg" />
              </div>
            ))}
          </div>
        </Card>
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          {[1, 3, 3, 6, 4, 1].map((rows, group) => (
            <Card key={group} className="p-5">
              <div className="flex items-center justify-between">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-3 w-14" />
              </div>
              <div className="mt-4 space-y-3">
                {Array.from({ length: rows }, (_, row) => (
                  <div key={row} className="flex items-center gap-3">
                    <Skeleton className="h-4 w-4 rounded" />
                    <Skeleton
                      className={`h-3 ${CELL_WIDTHS[(group + row) % CELL_WIDTHS.length]}`}
                    />
                  </div>
                ))}
              </div>
            </Card>
          ))}
        </div>
      </div>
    </Status>
  );
}
