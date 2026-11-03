import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { run } from "./ffmpeg.ts";
import { makeThumbnails, seekFilter, thumbnailArgs, thumbnailTimes } from "./thumbnails.ts";

vi.mock("./ffmpeg.ts", () => ({
  run: vi.fn(async (_command: string, args: string[]) => {
    await writeFile(args.at(-8) as string, "strip");
    await writeFile(args.at(-1) as string, "poster");
    return Buffer.alloc(0);
  }),
}));

const SCALE = "scale=-2:'min(360,floor(682*ih/iw/2)*2)'";
const POSTER_SCALE = "scale=640:360:force_original_aspect_ratio=decrease:force_divisible_by=2";

describe("thumbnailTimes", () => {
  it("picks the middle of each of 24 equal slices", () => {
    const times = thumbnailTimes(48);
    expect(times).toHaveLength(24);
    expect(times.slice(0, 2)).toEqual(["1.000", "3.000"]);
    expect(times.at(-1)).toBe("47.000");
  });
});

describe("thumbnailArgs", () => {
  it("opens the file once per frame, seeking before each input, and writes strip and poster", () => {
    const args = thumbnailArgs("src", 48, "out.jpg", "poster.jpg");
    expect(args.slice(4, 11)).toEqual(["-threads", "1", "-ss", "1.000", "-i", "src", "-threads"]);
    expect(args.filter((arg) => arg === "-i")).toHaveLength(24);
    expect(args.slice(-16)).toEqual([
      "-filter_complex",
      seekFilter(),
      "-map",
      "[out]",
      "-frames:v",
      "1",
      "-q:v",
      "5",
      "out.jpg",
      "-map",
      "[poster]",
      "-frames:v",
      "1",
      "-q:v",
      "3",
      "poster.jpg",
    ]);
  });
});

describe("seekFilter", () => {
  it("takes the poster from the first frame, scales every input and stacks all 24", () => {
    const parts = seekFilter().split(";");
    expect(parts).toHaveLength(27);
    expect(parts[0]).toBe("[0:v:0]split=2[f0][p0]");
    expect(parts[1]).toBe(`[p0]${POSTER_SCALE}[poster]`);
    expect(parts[2]).toBe(`[f0]${SCALE}[v0]`);
    expect(parts[25]).toBe(`[23:v:0]${SCALE}[v23]`);
    expect(parts[26]).toMatch(/^\[v0\]\[v1\].*\[v23\]hstack=inputs=24\[out\]$/);
  });
});

describe("makeThumbnails", () => {
  it("makes the strip and the poster in one ffmpeg run", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "thumbs-"));
    const info = { durationSeconds: 48, hasVideo: true, hasAudio: true };
    const { strip, poster } = await makeThumbnails("src", info, workDir);
    expect(strip.toString()).toBe("strip");
    expect(poster.toString()).toBe("poster");
    expect(run).toHaveBeenCalledWith(
      "ffmpeg",
      thumbnailArgs("src", 48, join(workDir, "thumb.jpg"), join(workDir, "poster.jpg")),
    );
  });
});
