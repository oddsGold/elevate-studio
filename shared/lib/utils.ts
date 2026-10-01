import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ["ui", "ui-lg", "ui-xl"],
      radius: ["ui", "ui-lg"],
      shadow: ["menu", "modal"],
      "font-weight": ["strong"],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
