import { twMerge } from "tailwind-merge";

export default function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={twMerge("animate-pulse rounded-md bg-gray-200 dark:bg-white/[0.06]", className)}
    />
  );
}
