"use client";

import { useState } from "react";
import { isValidEmail } from "@/shared/lib/validation";
import { FieldHint } from "./field-hint";

type Props = {
  value: string;
  onChange: (value: string) => void;
};

export function EmailInput({ value, onChange }: Props) {
  const [touched, setTouched] = useState(false);
  const invalid = touched && value.trim() !== "" && !isValidEmail(value);

  return (
    <>
      <input
        id="email"
        type="email"
        required
        autoComplete="email"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={() => setTouched(true)}
        aria-invalid={invalid}
        className={`bg-background rounded-md border px-3 py-2 text-sm shadow-none outline-none ${invalid ? "border-red-500" : "border-border"}`}
      />
      {invalid && <FieldHint error>Enter a valid email address.</FieldHint>}
    </>
  );
}
