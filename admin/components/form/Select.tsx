"use client";

import { useState, type ChangeEvent } from "react";
import { ChevronDown } from "lucide-react";

interface Option {
  value: string;
  label: string;
}

interface SelectProps {
  options: Option[];
  onChange: (value: string) => void;
  value: string;
  className?: string;
  hasError?: boolean;
  label?: string;
  id?: string;
  disabled?: boolean;
}

export default function Select({
  options,
  onChange,
  className = "",
  value = "",
  hasError = false,
  label,
  id,
  disabled = false,
}: SelectProps) {
  const [isFocused, setIsFocused] = useState(false);
  const raised =
    isFocused || Boolean(value) || options.some((option) => option.value === value && option.label);

  return (
    <div className="relative">
      {label && (
        <label
          htmlFor={id}
          className={`pointer-events-none absolute left-4 transition-all duration-200 ease-in-out ${
            raised
              ? `top-0 -translate-y-3 bg-white px-1 text-xs dark:bg-gray-900 ${hasError ? "text-error-500" : "text-gray-800 dark:text-white/90"}`
              : `top-[22px] -translate-y-1/2 text-sm ${hasError ? "text-error-500" : "text-gray-400 dark:text-white/30"}`
          }`}
        >
          {label}
        </label>
      )}
      <select
        id={id}
        disabled={disabled}
        className={`shadow-theme-xs h-11 w-full appearance-none rounded-lg border bg-transparent px-4 py-2.5 pr-11 text-sm focus:ring-3 focus:outline-hidden disabled:cursor-not-allowed disabled:opacity-40 dark:bg-gray-900 ${
          hasError
            ? "border-error-500 focus:border-error-300 focus:ring-error-500/20 dark:border-error-500"
            : "focus:border-brand-300 focus:ring-brand-500/20 dark:focus:border-brand-800 border-gray-300 dark:border-gray-700"
        } ${value ? "text-gray-800 dark:text-white/90" : "text-gray-400"} ${className}`}
        value={value}
        onChange={(event: ChangeEvent<HTMLSelectElement>) => onChange(event.target.value)}
        onFocus={() => setIsFocused(true)}
        onBlur={() => setIsFocused(false)}
      >
        {!options.some((option) => option.value === "") && (
          <option value="" disabled className="text-gray-700 dark:bg-gray-900 dark:text-gray-400" />
        )}
        {options.map((option) => (
          <option
            key={option.value}
            value={option.value}
            className="text-gray-700 dark:bg-gray-900 dark:text-gray-400"
          >
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute top-1/2 right-4 h-4 w-4 -translate-y-1/2 text-gray-500 dark:text-gray-400" />
    </div>
  );
}
