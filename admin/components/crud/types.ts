export type FilterOption = { value: string; label: string };

export type FilterField =
  | { key: string; label: string; type: "multiselect"; options: FilterOption[] }
  | { key: string; label: string; type: "date" }
  | { key: string; label: string; type: "flag" };

export type CrudColumn = { label: string; sort?: string; className?: string };

export function crudHref(
  path: string,
  params: URLSearchParams,
  changes: Record<string, string | null>,
) {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(changes)) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  const text = next.toString();
  return text ? `${path}?${text}` : path;
}

export function pageItems(current: number, total: number): (number | "...")[] {
  const pages = [...new Set([1, total, current - 1, current, current + 1])]
    .filter((page) => page >= 1 && page <= total)
    .sort((a, b) => a - b);
  const items: (number | "...")[] = [];
  pages.forEach((page, index) => {
    const gap = index > 0 ? page - pages[index - 1] : 0;
    if (gap === 2) items.push(page - 1);
    else if (gap > 2) items.push("...");
    items.push(page);
  });
  return items;
}
