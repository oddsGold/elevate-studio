"use client";

import type { ApexOptions } from "apexcharts";
import dynamic from "next/dynamic";
import type { DashboardDay, ProcessingDay } from "@/server/modules/stats";
import { formatBytes } from "@/shared/lib/format";
import { useTheme } from "@admin/context/ThemeContext";
import type { Theme } from "@admin/lib/theme";
import { formatCost, formatCount, formatDay } from "./format";

const Chart = dynamic(() => import("react-apexcharts"), { ssr: false });

const BRAND = "#465FFF";
const LIGHT = "#9CB9FF";
const LABEL = "#6B7280";

type Series = { name: string; data: (number | null)[] };
type ChartType = "area" | "bar";

function options(
  theme: Theme,
  type: ChartType,
  categories: string[],
  colors: string[],
  format: (value: number) => string,
  stacked = false,
): ApexOptions {
  return {
    chart: {
      fontFamily: "inherit",
      toolbar: { show: false },
      zoom: { enabled: false },
      stacked,
    },
    colors,
    legend: {
      show: colors.length > 1,
      position: "top",
      horizontalAlign: "left",
      labels: { colors: LABEL },
    },
    dataLabels: { enabled: false },
    stroke: { curve: "straight", width: type === "bar" ? 0 : 2 },
    fill:
      type === "bar"
        ? { type: "solid", opacity: 1 }
        : { type: "gradient", gradient: { opacityFrom: 0.45, opacityTo: 0 } },
    markers: { size: 0, hover: { size: 5 } },
    plotOptions: { bar: { columnWidth: "55%", borderRadius: 3 } },
    grid: {
      borderColor: "rgba(107, 114, 128, 0.15)",
      xaxis: { lines: { show: false } },
      yaxis: { lines: { show: true } },
    },
    tooltip: { theme, y: { formatter: (value) => format(value) } },
    xaxis: {
      categories,
      tickAmount: 6,
      axisBorder: { show: false },
      axisTicks: { show: false },
      tooltip: { enabled: false },
      labels: { rotate: 0, hideOverlappingLabels: true, style: { colors: LABEL } },
    },
    yaxis: {
      min: 0,
      forceNiceScale: true,
      labels: { formatter: (value) => format(value), style: { colors: [LABEL] } },
    },
    noData: { text: "No data yet", style: { color: LABEL } },
  };
}

function ChartCard({
  title,
  desc,
  type,
  series,
  chartOptions,
}: {
  title: string;
  desc: string;
  type: ChartType;
  series: Series[];
  chartOptions: ApexOptions;
}) {
  const points = series.reduce(
    (count, line) => count + line.data.filter((value) => value !== null).length,
    0,
  );
  const sparse = type === "area" && points <= 2;
  return (
    <div className="rounded-2xl border border-gray-200 bg-white px-5 pt-5 pb-3 sm:px-6 sm:pt-6 dark:border-gray-800 dark:bg-white/[0.03]">
      <h3 className="text-lg font-semibold text-gray-800 dark:text-white/90">{title}</h3>
      <p className="text-theme-sm mt-1 text-gray-500 dark:text-gray-400">{desc}</p>
      <div className="mt-4 min-h-[260px]">
        {points === 0 ? (
          <p className="text-theme-sm py-24 text-center text-gray-500 dark:text-gray-400">
            No data yet. It starts filling in from the day this page went live.
          </p>
        ) : (
          <Chart
            options={sparse ? { ...chartOptions, markers: { size: 4 } } : chartOptions}
            series={series}
            type={type}
            height={260}
          />
        )}
      </div>
    </div>
  );
}

export function ProcessingCostChart({ days }: { days: ProcessingDay[] }) {
  const { theme } = useTheme();
  const categories = days.map((day) => formatDay(day.day));
  return (
    <ChartCard
      title="Processing cost"
      desc="What Cloudflare and Runpod cost us per day"
      type="bar"
      series={[
        { name: "Cloudflare", data: days.map((day) => day.cloudflareMicroUsd) },
        { name: "Runpod", data: days.map((day) => day.runpodMicroUsd) },
      ]}
      chartOptions={options(theme, "bar", categories, [BRAND, LIGHT], formatCost, true)}
    />
  );
}

export default function DashboardCharts({ days }: { days: DashboardDay[] }) {
  const { theme } = useTheme();
  const categories = days.map((day) => formatDay(day.day));

  return (
    <div className="grid grid-cols-1 gap-4 md:gap-6 xl:grid-cols-2">
      <ChartCard
        title="Sign-ups"
        desc="New accounts per day"
        type="bar"
        series={[{ name: "Sign-ups", data: days.map((day) => day.signups) }]}
        chartOptions={options(theme, "bar", categories, [BRAND], (value) =>
          formatCount(Math.round(value)),
        )}
      />
      <ChartCard
        title="Active users"
        desc="People who used the platform or the editor that day"
        type="area"
        series={[{ name: "Active users", data: days.map((day) => day.active) }]}
        chartOptions={options(theme, "area", categories, [BRAND], (value) =>
          formatCount(Math.round(value)),
        )}
      />
      <ProcessingCostChart days={days} />
      <ChartCard
        title="Storage"
        desc="Files of all users at the end of each day"
        type="area"
        series={[
          {
            name: "Storage",
            data: days.map((day) => (day.storageBytes === null ? null : Number(day.storageBytes))),
          },
        ]}
        chartOptions={options(theme, "area", categories, [BRAND], (value) => formatBytes(value))}
      />
    </div>
  );
}
