import { z } from "zod";

export const MAX_NAME_LENGTH = 100;

export function nameSchema(fallback: string) {
  return z
    .string()
    .trim()
    .max(MAX_NAME_LENGTH, `Name must be at most ${MAX_NAME_LENGTH} characters`)
    .transform((name) => name || fallback);
}
