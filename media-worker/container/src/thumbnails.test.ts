import { describe, expect, it } from "vitest";
import { thumbnailFilter } from "./thumbnails.ts";

describe("thumbnailFilter", () => {
  it("takes 24 frames across the file at height 360, narrow enough for a 16384 px strip", () => {
    expect(thumbnailFilter(180.5)).toBe(
      "fps=24/180.5,scale=-2:'min(360,floor(682*ih/iw/2)*2)',tile=24x1",
    );
  });
});
