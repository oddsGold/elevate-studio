"use client";

import { useEffect, useRef, useState } from "react";
import { MAX_PROJECT_NAME_LENGTH } from "@/shared/schemas/project";

type Props = {
  initialName: string;
  onSubmit: (name: string) => void;
  onCancel: () => void;
};

export function RenameInput({ initialName, onSubmit, onCancel }: Props) {
  const [value, setValue] = useState(initialName);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  function finish(save: boolean) {
    if (done.current) return;
    done.current = true;
    if (save && value.trim() !== initialName) onSubmit(value);
    else onCancel();
  }

  return (
    <input
      ref={ref}
      aria-label="Project name"
      value={value}
      maxLength={MAX_PROJECT_NAME_LENGTH}
      spellCheck={false}
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") finish(true);
        if (event.key === "Escape") finish(false);
      }}
      onBlur={() => finish(true)}
      className="bg-raised border-brand rounded-ui h-6 w-full min-w-0 border px-2 outline-none"
    />
  );
}
