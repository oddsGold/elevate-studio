import { Info } from "lucide-react";

export default function InfoTooltip({ label, text }: { label: string; text: string }) {
  return (
    <span className="group/tip relative inline-flex">
      <button
        type="button"
        aria-label={label}
        className="rounded-full text-gray-400 hover:text-gray-700 focus:outline-none focus-visible:text-gray-700 dark:text-gray-500 dark:hover:text-gray-300 dark:focus-visible:text-gray-300"
      >
        <Info className="h-4 w-4" />
      </button>
      <span
        role="tooltip"
        className="text-theme-xs shadow-theme-lg invisible absolute top-full right-0 z-30 mt-2 w-64 rounded-lg bg-gray-900 px-3 py-2 leading-relaxed text-white opacity-0 transition-opacity group-focus-within/tip:visible group-focus-within/tip:opacity-100 group-hover/tip:visible group-hover/tip:opacity-100 dark:bg-gray-700"
      >
        {text}
      </span>
    </span>
  );
}
