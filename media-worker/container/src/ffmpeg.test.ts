import { describe, expect, it } from "vitest";
import { displaySize } from "./ffmpeg.ts";

describe("displaySize", () => {
  const info = { durationSeconds: 1, hasVideo: true, hasAudio: false, width: 1920, height: 1080 };

  it("swaps the sides of a video turned by a quarter", () => {
    expect(displaySize({ ...info, rotation: -90 })).toEqual({ width: 1080, height: 1920 });
    expect(displaySize({ ...info, rotation: 270 })).toEqual({ width: 1080, height: 1920 });
  });

  it("keeps the sides of an upright or upside-down video", () => {
    expect(displaySize(info)).toEqual({ width: 1920, height: 1080 });
    expect(displaySize({ ...info, rotation: 180 })).toEqual({ width: 1920, height: 1080 });
  });

  it("knows nothing about a file without a size", () => {
    expect(displaySize({ durationSeconds: 1, hasVideo: false, hasAudio: true })).toEqual({});
  });
});
