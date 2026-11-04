import { z } from "zod";
import { MAX_NAME_LENGTH, nameSchema } from "./name";

export const DEFAULT_PROJECT_NAME = "Untitled project";
export const MAX_PROJECT_NAME_LENGTH = MAX_NAME_LENGTH;

export const projectNameSchema = nameSchema(DEFAULT_PROJECT_NAME);

export const MAX_PROJECT_DURATION_MS = 24 * 60 * 60 * 1000;

const durationMsSchema = z
  .number()
  .min(0)
  .max(MAX_PROJECT_DURATION_MS)
  .transform((ms) => Math.round(ms));

export const projectMetadataSchema = z.object({
  name: projectNameSchema.optional(),
  durationMs: durationMsSchema.optional(),
});

export type ProjectMetadata = z.infer<typeof projectMetadataSchema>;

export const MAX_PROJECT_DATA_BYTES = 25 * 1024 * 1024;
export const MAX_PROJECT_CLIP_COUNT = 1_000_000;

export const projectDataCompleteSchema = z.object({
  r2Key: z.string().min(1).max(512),
  baseRevision: z.number().int().min(0),
  schemaVersion: z.number().int().min(1).max(1_000_000).optional(),
  durationMs: durationMsSchema.optional(),
  clipCount: z.number().int().min(0).max(MAX_PROJECT_CLIP_COUNT).optional(),
});

export type ProjectDataComplete = z.input<typeof projectDataCompleteSchema>;

export const MAX_PROJECT_COVER_BYTES = 2 * 1024 * 1024;

export const PROJECT_COVER_TYPES = {
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/png": "png",
} as const;

export type ProjectCoverType = keyof typeof PROJECT_COVER_TYPES;

export const projectCoverPresignSchema = z.object({
  mimeType: z.enum(Object.keys(PROJECT_COVER_TYPES) as [ProjectCoverType, ...ProjectCoverType[]]),
});

export const projectCoverCompleteSchema = z.object({ r2Key: z.string().min(1).max(512) });
