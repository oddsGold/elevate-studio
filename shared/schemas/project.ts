import { z } from "zod";
import { MAX_NAME_LENGTH, nameSchema } from "./name";

export const DEFAULT_PROJECT_NAME = "Untitled project";
export const MAX_PROJECT_NAME_LENGTH = MAX_NAME_LENGTH;

export const projectNameSchema = nameSchema(DEFAULT_PROJECT_NAME);

export const MAX_PROJECT_DURATION_MS = 24 * 60 * 60 * 1000;

export const projectMetadataSchema = z.object({
  name: projectNameSchema.optional(),
  durationMs: z
    .number()
    .min(0)
    .max(MAX_PROJECT_DURATION_MS)
    .transform((ms) => Math.round(ms))
    .optional(),
});

export type ProjectMetadata = z.infer<typeof projectMetadataSchema>;
