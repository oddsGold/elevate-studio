"use client";

import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";

type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> & { invalid?: boolean };

export function PasswordInput({ className, invalid, ...props }: Props) {
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;

  return (
    <div className="relative">
      <input
        {...props}
        type={visible ? "text" : "password"}
        aria-invalid={invalid}
        className={`bg-background w-full rounded-md border py-2 pr-10 pl-3 text-sm shadow-none outline-none ${invalid ? "border-red-500" : "border-border"} ${className ?? ""}`}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? "Hide password" : "Show password"}
        className="text-muted hover:text-foreground absolute inset-y-0 right-0 flex w-10 items-center justify-center outline-none"
      >
        <Icon className="size-4" />
      </button>
    </div>
  );
}
