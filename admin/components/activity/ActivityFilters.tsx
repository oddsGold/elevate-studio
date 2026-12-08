"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AUDIT_ACTIONS, AUDIT_GROUPS } from "@/server/modules/admin-audit/catalog";
import InputField from "@admin/components/form/InputField";
import Select from "@admin/components/form/Select";
import Button from "@admin/components/ui/button/Button";

type Values = Partial<Record<"actor" | "action" | "from" | "to" | "q", string>>;

const actionOptions = [
  { value: "", label: "All actions" },
  ...AUDIT_GROUPS.flatMap((group) => [
    { value: `group:${group}`, label: `${group}: all` },
    ...Object.entries(AUDIT_ACTIONS)
      .filter(([, action]) => action.group === group)
      .map(([key, action]) => ({ value: key, label: `${group}: ${action.label}` })),
  ]),
];

export default function ActivityFilters({
  actors,
  values,
}: {
  actors: { value: string; label: string }[];
  values: Values;
}) {
  const router = useRouter();
  const [form, setForm] = useState<Values>(values);
  const set = (key: keyof Values) => (value: string) => setForm({ ...form, [key]: value });

  const apply = () => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(form)) {
      if (value?.trim()) query.set(key, value.trim());
    }
    const text = query.toString();
    router.push(text ? `/activity?${text}` : "/activity");
  };

  return (
    <form
      className="grid gap-4 rounded-2xl border border-gray-200 bg-white p-5 md:grid-cols-2 xl:grid-cols-5 dark:border-gray-800 dark:bg-white/[0.03]"
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
    >
      <Select
        id="activity-actor"
        label="Admin"
        options={[{ value: "", label: "All admins" }, ...actors]}
        value={form.actor ?? ""}
        onChange={set("actor")}
      />
      <Select
        id="activity-action"
        label="Action"
        options={actionOptions}
        value={form.action ?? ""}
        onChange={set("action")}
      />
      <InputField
        id="activity-from"
        type="date"
        label="From"
        value={form.from ?? ""}
        onChange={(event) => set("from")(event.target.value)}
      />
      <InputField
        id="activity-to"
        type="date"
        label="To"
        value={form.to ?? ""}
        onChange={(event) => set("to")(event.target.value)}
      />
      <InputField
        id="activity-search"
        label="Email, role or reason"
        value={form.q ?? ""}
        onChange={(event) => set("q")(event.target.value)}
      />
      <div className="flex items-center justify-end gap-3 md:col-span-2 xl:col-span-5">
        <Link
          href="/activity"
          onClick={() => setForm({})}
          className="text-sm text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300"
        >
          Reset
        </Link>
        <Button size="sm" type="submit">
          Apply
        </Button>
      </div>
    </form>
  );
}
