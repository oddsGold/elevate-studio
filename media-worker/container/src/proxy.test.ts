import { describe, expect, it } from "vitest";
import {
  audioProxyArgs,
  proxyArgs,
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
