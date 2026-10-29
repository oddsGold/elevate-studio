import { describe, expect, it } from "vitest";
import {
  clampRange,
  isLongFile,
  audioProxyArgs,
  networkInputArgs,
  PROXY_LEVELS,
  proxyArgs,
  proxyLevelsArgs,
  proxyLevelsFor,
  proxyNeeded,
  proxyScaleFilter,
  proxyVideoKbps,
} from "./proxy.ts";

const HD = { durationSeconds: 100, hasVideo: true, hasAudio: true, width: 1920, height: 1080 };
const MB = 1_048_576;

describe("proxyNeeded", () => {
  it("skips a light file that is no larger than 1920 px", () => {
    expect(proxyNeeded(HD, 100 * MB)).toBe(false);
    expect(proxyNeeded({ ...HD, width: 1080, height: 1920 }, 50 * MB)).toBe(false);
  });

  it("makes a proxy above 1 MB/s or above 1920 px", () => {
    expect(proxyNeeded(HD, 100 * MB + 100)).toBe(true);
    expect(proxyNeeded({ ...HD, width: 1924, height: 1040 }, 10 * MB)).toBe(true);
    expect(proxyNeeded({ ...HD, width: 2160, height: 3840 }, 10 * MB)).toBe(true);
  });

  it("makes a proxy when the size, duration or dimensions are unknown", () => {
    expect(proxyNeeded({ ...HD, durationSeconds: 0 }, 10 * MB)).toBe(true);
    expect(proxyNeeded(HD, 0)).toBe(true);
    expect(proxyNeeded({ durationSeconds: 100, hasVideo: true, hasAudio: false }, MB)).toBe(true);
  });

  it("never makes one for a file without video", () => {
    expect(proxyNeeded({ ...HD, hasVideo: false }, 500 * MB)).toBe(false);
  });
});

describe("proxyArgs", () => {
  it("encodes H.264 capped to 1 MB/s with AAC, a keyframe every second and faststart", () => {
    expect(proxyVideoKbps()).toBe(8260);
    const args = proxyArgs("src", "out.mp4");
    expect(args.slice(0, 8)).toEqual(["-v", "error", "-nostdin", "-y", "-i", "src", "-sn", "-dn"]);
    expect(args).toEqual(
      expect.arrayContaining(["libx264", "veryfast", "8260k", "16520k", "yuv420p", "aac", "128k"]),
    );
    expect(args[args.indexOf("-vf") + 1]).toBe(proxyScaleFilter());
    expect(args[args.indexOf("-force_key_frames") + 1]).toBe("expr:gte(t,n_forced*1)");
    expect(args.slice(-3)).toEqual(["-movflags", "+faststart", "out.mp4"]);
  });

  it("never upscales and keeps even dimensions", () => {
    expect(proxyScaleFilter()).toBe(
      "scale=w='min(1920,iw)':h='min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
    );
  });
});

describe("proxyLevelsArgs", () => {
  const [high, medium, low] = PROXY_LEVELS;

  it("has the client's three levels", () => {
    expect(PROXY_LEVELS).toEqual([
      { name: "high", maxEdge: 1920, crf: 23, maxrateKbps: 6000 },
      { name: "medium", maxEdge: 1280, crf: 24, maxrateKbps: 3000 },
      { name: "low", maxEdge: 640, crf: 28, maxrateKbps: 800 },
    ]);
  });

  it("reads the source once and writes every level as its own output", () => {
    const args = proxyLevelsArgs("src", [
      { level: high, path: "high.mp4" },
      { level: medium, path: "medium.mp4" },
      { level: low, path: "low.mp4" },
    ]);
    expect(args.filter((arg) => arg === "-i")).toHaveLength(1);
    expect(args.slice(0, 6)).toEqual(["-v", "error", "-nostdin", "-y", "-i", "src"]);
    const outputs = ["high.mp4", "medium.mp4", "low.mp4"].map((file) => args.indexOf(file));
    expect(outputs.every((index, i) => index > (outputs[i - 1] ?? 0))).toBe(true);
    expect(args.at(-1)).toBe("low.mp4");
  });

  it("writes the audio copy as one more output of the same run", () => {
    const args = proxyLevelsArgs("src", [{ level: low, path: "low.mp4" }], "audio.m4a");
    expect(args.filter((arg) => arg === "-i")).toHaveLength(1);
    expect(args.slice(args.indexOf("low.mp4") + 1)).toEqual([
      "-vn",
      "-sn",
      "-dn",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      "audio.m4a",
    ]);
  });

  it("caps quality and bitrate per level with a keyframe every second", () => {
    const args = proxyLevelsArgs("src", [{ level: medium, path: "medium.mp4" }]);
    expect(args.slice(6)).toEqual([
      "-sn",
      "-dn",
      "-vf",
      proxyScaleFilter(1280),
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "24",
      "-maxrate",
      "3000k",
      "-bufsize",
      "6000k",
      "-force_key_frames",
      "expr:gte(t,n_forced*1)",
      "-pix_fmt",
      "yuv420p",
      "-an",
      "-movflags",
      "+faststart",
      "medium.mp4",
    ]);
  });
});

describe("proxyLevelsFor", () => {
  const levels = (width?: number, height?: number) =>
    proxyLevelsFor({ durationSeconds: 1, hasVideo: true, hasAudio: false, width, height }).map(
      (level) => level.name,
    );

  it("skips the levels above the first one the source fits under", () => {
    expect(levels(3840, 2160)).toEqual(["high", "medium", "low"]);
    expect(levels(1080, 1920)).toEqual(["high", "medium", "low"]);
    expect(levels(1280, 720)).toEqual(["medium", "low"]);
    expect(levels(854, 480)).toEqual(["medium", "low"]);
    expect(levels(640, 360)).toEqual(["low"]);
    expect(levels(320, 240)).toEqual(["low"]);
  });

  it("makes every level when the size is unknown", () => {
    expect(levels()).toEqual(["high", "medium", "low"]);
  });
});

describe("proxyLevelsArgs for a range", () => {
  const [, , low] = PROXY_LEVELS;
  const url = "https://r2.test/source.mov?X-Amz-Signature=1";

  it("jumps to the start and stops reading at the end before opening the source", () => {
    const args = proxyLevelsArgs(url, [{ level: low, path: "low.mp4" }], undefined, {
      startMs: 6_235_000,
      endMs: 6_425_500,
    });
    const input = args.indexOf("-i");
    expect(args.slice(input - 4, input + 2)).toEqual([
      "-ss",
      "6235.000",
      "-t",
      "190.500",
      "-i",
      url,
    ]);
    expect(args.indexOf("-reconnect")).toBeLessThan(input);
    expect(args).toContain("-an");
  });
});

describe("networkInputArgs", () => {
  it("reconnects when the source is a link and adds nothing for a local file", () => {
    expect(networkInputArgs("https://r2.test/source.mov")).toEqual([
      "-reconnect",
      "1",
      "-reconnect_on_network_error",
      "1",
      "-reconnect_delay_max",
      "10",
    ]);
    expect(networkInputArgs("/tmp/media/source")).toEqual([]);
  });
});

describe("clampRange", () => {
  it("keeps the range inside the file", () => {
    expect(clampRange({ startMs: -5_000, endMs: 10_000 }, HD)).toEqual({
      startMs: 0,
      endMs: 10_000,
    });
    expect(clampRange({ startMs: 95_000, endMs: 105_000 }, HD)).toEqual({
      startMs: 95_000,
      endMs: 100_000,
    });
  });

  it("returns nothing for a range outside the file", () => {
    expect(clampRange({ startMs: 100_000, endMs: 110_000 }, HD)).toBeNull();
    expect(clampRange({ startMs: 5_000, endMs: 5_000 }, HD)).toBeNull();
  });

  it("trusts the range when the duration is unknown", () => {
    const unknown = { durationSeconds: 0, hasVideo: true, hasAudio: false };
    expect(clampRange({ startMs: 5_000, endMs: 9_000 }, unknown)).toEqual({
      startMs: 5_000,
      endMs: 9_000,
    });
  });
});

describe("audioProxyArgs", () => {
  it("keeps only the sound as AAC 128k", () => {
    expect(audioProxyArgs("src", "audio.m4a")).toEqual([
      "-v",
      "error",
      "-nostdin",
      "-y",
      "-i",
      "src",
      "-vn",
      "-sn",
      "-dn",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      "audio.m4a",
    ]);
  });
});

describe("isLongFile", () => {
  const file = (minutes: number, width: number, height: number) => ({
    durationSeconds: minutes * 60,
    hasVideo: true,
    hasAudio: true,
    width,
    height,
  });

  it("uses 15 minutes for 4K and 30 minutes for 1080p and less", () => {
    expect(isLongFile(file(15, 3840, 2160))).toBe(false);
    expect(isLongFile(file(15.1, 3840, 2160))).toBe(true);
    expect(isLongFile(file(15.1, 2160, 3840))).toBe(true);
    expect(isLongFile(file(30, 1920, 1080))).toBe(false);
    expect(isLongFile(file(30.1, 1080, 1920))).toBe(true);
    expect(isLongFile(file(31, 1280, 720))).toBe(true);
  });

  it("uses the 1080p limit when the size is unknown", () => {
    expect(isLongFile({ durationSeconds: 20 * 60, hasVideo: true, hasAudio: false })).toBe(false);
    expect(isLongFile({ durationSeconds: 31 * 60, hasVideo: true, hasAudio: false })).toBe(true);
  });
});
