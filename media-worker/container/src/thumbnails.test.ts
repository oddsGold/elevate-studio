import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { run } from "./ffmpeg.ts";
import {
  makeThumbnails,
  seekFilter,
  thumbnailArgs,
  thumbnailFilter,
  thumbnailTimes,
} from "./thumbnails.ts";

vi.mock("./ffmpeg.ts", () => ({
  run: vi.fn(async (_command: string, args: string[]) => {
    await writeFile(args.at(-1) as string, "jpg");
    return Buffer.alloc(0);
  }),
}));

const SCALE = "scale=-2:'min(360,floor(682*ih/iw/2)*2)'";

describe("thumbnailFilter", () => {
  it("takes 24 frames across the file at height 360, narrow enough for a 16384 px strip", () => {
    expect(thumbnailFilter(180.5)).toBe(`fps=24/180.5,${SCALE},tile=24x1`);
  });
});

describe("thumbnailTimes", () => {
  it("picks the middle of each of 24 equal slices", () => {
    const times = thumbnailTimes(48);
    expect(times).toHaveLength(24);
    expect(times.slice(0, 2)).toEqual(["1.000", "3.000"]);
    expect(times.at(-1)).toBe("47.000");
  });
});

describe("thumbnailArgs", () => {
  it("decodes the whole file once for the full method", () => {
    expect(thumbnailArgs("full", "src", 180.5, "out.jpg")).toEqual([
      "-v",
      "error",
      "-nostdin",
      "-y",
      "-i",
      "src",
      "-vf",
      thumbnailFilter(180.5),
      "-frames:v",
      "1",
      "-q:v",
      "5",
      "out.jpg",
    ]);
  });

  it("opens the file once per frame, seeking before each input, and stacks the frames", () => {
    const args = thumbnailArgs("seek", "src", 48, "out.jpg");
    expect(args.slice(4, 11)).toEqual(["-threads", "1", "-ss", "1.000", "-i", "src", "-threads"]);
    expect(args.filter((arg) => arg === "-i")).toHaveLength(24);
    expect(args).not.toContain("-noaccurate_seek");
    expect(args.slice(-9)).toEqual([
      "-filter_complex",
      seekFilter(),
      "-map",
      "[out]",
      "-frames:v",
      "1",
      "-q:v",
      "5",
      "out.jpg",
    ]);
  });

  it("stops at the nearest keyframe for the keyframe method", () => {
    const args = thumbnailArgs("keyframe", "src", 48, "out.jpg");
    expect(args.slice(4, 12)).toEqual([
      "-threads",
      "1",
      "-noaccurate_seek",
      "-ss",
      "1.000",
      "-i",
      "src",
      "-threads",
    ]);
    expect(args.filter((arg) => arg === "-noaccurate_seek")).toHaveLength(24);
  });
});

describe("seekFilter", () => {
  it("scales every input and stacks all 24 side by side", () => {
    const parts = seekFilter().split(";");
    expect(parts).toHaveLength(25);
    expect(parts[0]).toBe(`[0:v:0]${SCALE}[v0]`);
    expect(parts[23]).toBe(`[23:v:0]${SCALE}[v23]`);
    expect(parts[24]).toMatch(/^\[v0\]\[v1\].*\[v23\]hstack=inputs=24\[out\]$/);
  });
});

describe("makeThumbnails", () => {
  it("uses the seek method for real jobs", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "thumbs-"));
    const info = { durationSeconds: 48, hasVideo: true, hasAudio: true };
    const strip = await makeThumbnails("src", info, workDir);
    expect(strip.toString()).toBe("jpg");
    expect(run).toHaveBeenCalledWith(
      "ffmpeg",
      thumbnailArgs("seek", "src", 48, join(workDir, "thumb.jpg")),
    );
  });
});
