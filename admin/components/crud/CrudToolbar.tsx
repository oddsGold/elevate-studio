"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search, SlidersHorizontal, Trash2, X } from "lucide-react";
import { crudHref, type FilterField } from "@admin/components/crud/types";
import Checkbox from "@admin/components/form/Checkbox";
import InputField from "@admin/components/form/InputField";
import Button from "@admin/components/ui/button/Button";
import { Modal } from "@admin/components/ui/modal/Modal";

const SEARCH_MIN = 3;
const SEARCH_DELAY_MS = 600;

const chipClass =
  "text-theme-sm shadow-theme-xs inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2.5 font-medium text-gray-700 hover:bg-gray-50 hover:text-gray-800 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400 dark:hover:bg-white/[0.03] dark:hover:text-gray-300";

type Chip = { id: string; label: string; changes: Record<string, string | null> };

function chipsOf(fields: FilterField[], params: URLSearchParams): Chip[] {
  return fields.flatMap((field): Chip[] => {
    const value = params.get(field.key);
    if (!value) return [];
    if (field.type === "flag")
      return [{ id: field.key, label: field.label, changes: { [field.key]: null } }];
    if (field.type === "date") {
      return [{ id: field.key, label: `${field.label}: ${value}`, changes: { [field.key]: null } }];
    }
    const selected = value.split(",");
    return selected.flatMap((item) => {
      const option = field.options.find((candidate) => candidate.value === item);
      if (!option) return [];
      const rest = selected.filter((other) => other !== item).join(",");
      return [
        {
          id: `${field.key}-${item}`,
          label: `${field.label}: ${option.label}`,
          changes: { [field.key]: rest || null },
        },
      ];
    });
  });
}

function FiltersModal({
  fields,
  params,
  onClose,
  onApply,
}: {
  fields: FilterField[];
  params: URLSearchParams;
  onClose: () => void;
  onApply: (changes: Record<string, string | null>) => void;
}) {
  const [form, setForm] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((field) => [field.key, params.get(field.key) ?? ""])),
  );

  const toggle = (key: string, value: string, checked: boolean) => {
    const current = (form[key] ?? "").split(",").filter(Boolean);
    const next = checked ? [...current, value] : current.filter((item) => item !== value);
    setForm({ ...form, [key]: next.join(",") });
  };

  return (
    <Modal isOpen onClose={onClose} className="m-4 max-w-[640px]">
      <form
        className="relative w-full rounded-3xl bg-white p-6 lg:p-10 dark:bg-gray-900"
        onSubmit={(event) => {
          event.preventDefault();
          onApply(Object.fromEntries(fields.map((field) => [field.key, form[field.key] || null])));
        }}
      >
        <h4 className="mb-6 text-2xl font-semibold text-gray-800 dark:text-white/90">Filters</h4>
        <div className="custom-scrollbar max-h-[60vh] space-y-6 overflow-y-auto pr-2">
          {fields
            .filter((field) => field.type === "multiselect")
            .map((field) => (
              <fieldset key={field.key}>
                <legend className="mb-3 text-sm font-medium text-gray-700 dark:text-gray-300">
                  {field.label}
                </legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  {field.options.map((option) => (
                    <Checkbox
                      key={option.value}
                      id={`filter-${field.key}-${option.value}`}
                      label={option.label}
                      checked={(form[field.key] ?? "").split(",").includes(option.value)}
                      onChange={(checked) => toggle(field.key, option.value, checked)}
                    />
                  ))}
                </div>
              </fieldset>
            ))}
          <div className="grid gap-4 sm:grid-cols-2">
            {fields
              .filter((field) => field.type === "date")
              .map((field) => (
                <InputField
                  key={field.key}
                  id={`filter-${field.key}`}
                  type="date"
                  label={field.label}
                  value={form[field.key] ?? ""}
                  onChange={(event) => setForm({ ...form, [field.key]: event.target.value })}
                />
              ))}
          </div>
          <div className="space-y-3">
            {fields
              .filter((field) => field.type === "flag")
              .map((field) => (
                <Checkbox
                  key={field.key}
                  id={`filter-${field.key}`}
                  label={field.label}
                  checked={form[field.key] === "1"}
                  onChange={(checked) => setForm({ ...form, [field.key]: checked ? "1" : "" })}
                />
              ))}
          </div>
        </div>
        <div className="mt-8 flex items-center justify-end gap-3">
          <Button size="sm" variant="outline" type="button" onClick={onClose}>
            Close
          </Button>
          <Button size="sm" type="submit">
            Apply filters
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export default function CrudToolbar({
  fields,
  pageSize,
  pageSizes,
  defaultPageSize,
  searchPlaceholder = "Search...",
  actions,
}: {
  fields: FilterField[];
  pageSize: number;
  pageSizes: readonly number[];
  defaultPageSize: number;
  searchPlaceholder?: string;
  actions?: ReactNode;
}) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const current = new URLSearchParams(params.toString());
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState(params.get("q") ?? "");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const go = (changes: Record<string, string | null>, replace = false) => {
    const href = crudHref(path, current, { ...changes, page: null });
    if (replace) router.replace(href);
    else router.push(href);
  };

  const onSearch = (value: string) => {
    setSearch(value);
    if (timer.current) clearTimeout(timer.current);
    const text = value.trim();
    if (text && text.length < SEARCH_MIN) return;
    timer.current = setTimeout(() => go({ q: text || null }, true), text ? SEARCH_DELAY_MS : 0);
  };

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const chips = chipsOf(fields, current);

  return (
    <>
      <div
        className={`flex flex-wrap items-start justify-end gap-2 px-5 pt-5 ${
          fields.length === 0 && !actions ? "hidden" : ""
        }`}
      >
        <div className="flex flex-1 flex-wrap justify-end gap-2">
          {chips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              className={chipClass}
              onClick={() => go(chip.changes)}
            >
              {chip.label}
              <X className="h-4 w-4" />
            </button>
          ))}
        </div>
        <div className="flex shrink-0 gap-2">
          {chips.length > 0 && (
            <button
              type="button"
              className={`${chipClass} border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700 dark:border-red-800/50 dark:bg-red-900/10 dark:text-red-400 dark:hover:bg-red-900/20 dark:hover:text-red-300`}
              onClick={() => go(Object.fromEntries(fields.map((field) => [field.key, null])))}
            >
              <Trash2 className="h-4 w-4" />
              Clear filters
            </button>
          )}
          {fields.length > 0 && (
            <button type="button" className={chipClass} onClick={() => setOpen(true)}>
              <SlidersHorizontal className="h-4 w-4" />
              Filters
            </button>
          )}
          {actions}
        </div>
      </div>
      <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <label className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400">
          Show
          <select
            value={pageSize}
            onChange={(event) => {
              const size = Number(event.target.value);
              go({ limit: size === defaultPageSize ? null : String(size) });
            }}
            className="h-9 rounded-lg border border-gray-300 bg-transparent px-2 text-sm text-gray-800 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90"
          >
            {pageSizes.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
          entries
        </label>
        <div className="relative">
          <Search className="absolute top-1/2 left-4 h-5 w-5 -translate-y-1/2 text-gray-500 dark:text-gray-400" />
          <input
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            placeholder={searchPlaceholder}
            aria-label="Search"
            className="shadow-theme-xs focus:border-brand-300 focus:ring-brand-500/10 dark:focus:border-brand-800 h-11 w-full rounded-lg border border-gray-300 bg-transparent py-2.5 pr-10 pl-11 text-sm text-gray-800 placeholder:text-gray-400 focus:ring-3 focus:outline-hidden xl:w-[340px] dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30"
          />
          {search && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => onSearch("")}
              className="absolute top-1/2 right-3 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
      {open && (
        <FiltersModal
          fields={fields}
          params={current}
          onClose={() => setOpen(false)}
          onApply={(changes) => {
            setOpen(false);
            go(changes);
          }}
        />
      )}
    </>
  );
}
