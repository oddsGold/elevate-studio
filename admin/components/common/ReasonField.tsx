"use client";

import { REASON_MAX_LENGTH, type ReasonRule } from "@/server/modules/admin-audit/catalog";
import TextArea from "@admin/components/form/TextArea";

export default function ReasonField({
  id = "reason",
  rule,
  value,
  onChange,
}: {
  id?: string;
  rule: ReasonRule;
  value: string;
  onChange: (value: string) => void;
}) {
  if (rule === "none") return null;
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm text-gray-700 dark:text-gray-400">
        {rule === "required" ? "Reason" : "Reason (optional)"}
      </label>
      <TextArea
        id={id}
        rows={3}
        value={value}
        onChange={onChange}
        maxLength={REASON_MAX_LENGTH}
        placeholder="Why? It is saved in the activity log."
      />
    </div>
  );
}
