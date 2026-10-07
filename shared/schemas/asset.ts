import { z } from "zod";

export const MAX_ASSET_TAGS = 100;
export const MAX_ASSET_TAG_LENGTH = 64;

// Same cleanup as Elevate 2.0: entries that can't be stored are dropped, not rejected,
// so one bad tag from the editor doesn't lose the others.
export function cleanTags(tags: unknown[]) {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    if (typeof raw !== "string") continue;
    const tag = raw.trim();
    if (!tag || tag.length > MAX_ASSET_TAG_LENGTH || tag.includes("\u0000")) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(tag);
    if (result.length === MAX_ASSET_TAGS) break;
  }
  return result;
}

export const assetTagsSchema = z.object({
  tags: z.array(z.unknown()).max(10_000).transform(cleanTags),
});

export const DERIVED_KINDS = ["proxy", "audio"] as const;
export type DerivedKind = (typeof DERIVED_KINDS)[number];

export const derivedPresignSchema = z.object({
  kind: z.enum(DERIVED_KINDS),
  mimeType: z.string().trim().toLowerCase().min(1).max(255),
});

export const derivedCompleteSchema = z.object({
  kind: z.enum(DERIVED_KINDS),
  r2Key: z.string().min(1).max(1024),
});
