import { z } from "zod";

export const DEFAULT_PROJECT_NAME = "Untitled project";
export const MAX_PROJECT_NAME_LENGTH = 100;

export const projectNameSchema = z
  .string()
  .trim()
  .max(MAX_PROJECT_NAME_LENGTH, `Name must be at most ${MAX_PROJECT_NAME_LENGTH} characters`)
  .transform((name) => name || DEFAULT_PROJECT_NAME);
