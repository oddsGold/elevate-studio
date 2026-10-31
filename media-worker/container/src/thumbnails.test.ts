import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { run } from "./ffmpeg.ts";
import { makeThumbnails, seekFilter, thumbnailArgs, thumbnailTimes } from "./thumbnails.ts";

vi.mock("./ffmpeg.ts", () => ({
  run: vi.fn(async (_command: string, args: string[]) => {
    await writeFile(args.at(-1) as string, "jpg");
    return Buffer.alloc(0);
  }),
}));

const SCALE = "scale=-2:'min(360,floor(682*ih/iw/2)*2)'";

describe("thumbnailTimes", () => {
  it("picks the middle of each of 24 equal slices", () => {
    const times = thumbnailTimes(48);
    expect(times).toHaveLength(24);
    expect(times.slice(0, 2)).toEqual(["1.000", "3.000"]);
    expect(times.at(-1)).toBe("47.000");
  });
});

describe("thumbnailArgs", () => {
  it("opens the file once per frame, seeking before each input, and stacks the frames", () => {
    const args = thumbnailArgs("src", 48, "out.jpg");
    expect(args.slice(4, 11)).toEqual(["-threads", "1", "-ss", "1.000", "-i", "src", "-threads"]);
    expect(args.filter((arg) => arg === "-i")).toHaveLength(24);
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
  it("seeks to 24 frames and stacks them into one strip", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "thumbs-"));
    const info = { durationSeconds: 48, hasVideo: true, hasAudio: true };
    const strip = await makeThumbnails("src", info, workDir);
    expect(strip.toString()).toBe("jpg");
    expect(run).toHaveBeenCalledWith(
      "ffmpeg",
      thumbnailArgs("src", 48, join(workDir, "thumb.jpg")),
    );
  });
});
