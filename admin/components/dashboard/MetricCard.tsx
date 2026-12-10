import type { LucideIcon } from "lucide-react";

type MetricCardProps = {
  icon: LucideIcon;
  label: string;
  value: string;
  details?: string[];
};

export default function MetricCard({ icon: Icon, label, value, details = [] }: MetricCardProps) {
  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-5 md:p-6 dark:border-gray-800 dark:bg-white/[0.03]">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-gray-100 dark:bg-gray-800">
        <Icon className="size-6 text-gray-800 dark:text-white/90" />
      </div>
      <div className="mt-5">
        <span className="text-sm text-gray-500 dark:text-gray-400">{label}</span>
        <h4 className="text-title-sm mt-2 font-bold text-gray-800 dark:text-white/90">{value}</h4>
        {details.length > 0 && (
          <ul className="text-theme-sm mt-3 space-y-1 text-gray-500 dark:text-gray-400">
            {details.map((detail) => (
              <li key={detail}>{detail}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
