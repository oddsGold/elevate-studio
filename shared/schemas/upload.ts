import { z } from "zod";

const MB = 1024 * 1024;

export const MAX_UPLOAD_BYTES = 3 * 1024 * MB;
export const SINGLE_UPLOAD_MAX_BYTES = 100 * MB;
export const UPLOAD_PART_BYTES = 10 * MB;
export const MAX_UPLOAD_PARTS = 10_000;
export const MAX_FILE_NAME_LENGTH = 255;

export const uploadPresignSchema = z.object({
  filename: z.string().trim().min(1).max(MAX_FILE_NAME_LENGTH),
  mimeType: z.string().trim().toLowerCase().min(1).max(255),
  fileSize: z.number().int().min(1),
  targetType: z.literal("editor-asset"),
  targetId: z.string().min(1).max(64),
});

export const uploadIdSchema = z.object({ uploadId: z.string().min(1).max(64) });

export const uploadCompleteSchema = uploadIdSchema.extend({
  parts: z
    .array(
      z.object({
        partNumber: z.number().int().min(1).max(MAX_UPLOAD_PARTS),
        etag: z.string().trim().min(1).max(128),
      }),
    )
    .max(MAX_UPLOAD_PARTS)
    .optional(),
});

export type UploadPresign = z.input<typeof uploadPresignSchema>;
