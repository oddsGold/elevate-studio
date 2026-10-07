import { describe, expect, it } from "vitest";
import { assetTagsSchema, cleanTags, MAX_ASSET_TAGS } from "./asset";

describe("cleanTags", () => {
  it("trims, drops what can't be stored and keeps the first spelling of a repeat", () => {
    expect(
      cleanTags([
        " scene:intro ",
        "",
        "  ",
        42,
        null,
        "x".repeat(65),
        "a\u0000b",
        "Scene:Intro",
        "b-roll",
      ]),
    ).toEqual(["scene:intro", "b-roll"]);
  });

  it("keeps at most 100 tags", () => {
    const tags = Array.from({ length: 150 }, (_, i) => `tag-${i}`);
    expect(cleanTags(tags)).toEqual(tags.slice(0, MAX_ASSET_TAGS));
  });
});

describe("assetTagsSchema", () => {
  it("requires a list of tags", () => {
    expect(assetTagsSchema.parse({ tags: ["a", "A"] })).toEqual({ tags: ["a"] });
    expect(assetTagsSchema.parse({ tags: [] })).toEqual({ tags: [] });
    for (const body of [{}, { tags: "a" }, { tags: null }, null]) {
      expect(assetTagsSchema.safeParse(body).success).toBe(false);
    }
  });
});
