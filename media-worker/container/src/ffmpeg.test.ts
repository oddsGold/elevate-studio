import { EventEmitter } from "node:events";
import { spawn } from "node:child_process";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { displaySize, lastProgressSeconds, probe } from "./ffmpeg.ts";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

const outputs: Record<string, string> = {};

function fakeProcess(command: string) {
  const child = Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
  });
  setImmediate(() => {
    child.stdout.emit("data", Buffer.from(outputs[command] ?? ""));
    child.emit("close", 0);
  });
  return child;
}

const probeOutput = (duration?: string) =>
  JSON.stringify({
    ...(duration === undefined ? {} : { format: { duration } }),
    streams: [{ codec_type: "video", width: 640, height: 360 }, { codec_type: "audio" }],
  });

const PROGRESS = [
  "out_time_us=N/A",
  "progress=continue",
  "out_time_us=3000000",
  "progress=continue",
  "out_time_us=6040000",
  "progress=end",
].join("\n");

beforeEach(() => {
  vi.mocked(spawn).mockReset();
  vi.mocked(spawn).mockImplementation(
    (command: string) => fakeProcess(command) as unknown as ReturnType<typeof spawn>,
  );
  for (const command of Object.keys(outputs)) delete outputs[command];
});

const commands = () => vi.mocked(spawn).mock.calls.map((call) => call[0]);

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

describe("lastProgressSeconds", () => {
  it("takes the latest time ffmpeg reached", () => {
    expect(lastProgressSeconds(PROGRESS)).toBe(6.04);
  });

  it("is zero when ffmpeg reported no time", () => {
    expect(lastProgressSeconds("out_time_us=N/A\nprogress=end")).toBe(0);
    expect(lastProgressSeconds("")).toBe(0);
  });
});

describe("probe", () => {
  it("takes the duration from the file header", async () => {
    outputs.ffprobe = probeOutput("12.5");

    const info = await probe("source", { readToEnd: true });

    expect(info).toEqual({
      durationSeconds: 12.5,
      hasVideo: true,
      hasAudio: true,
      width: 640,
      height: 360,
    });
    expect(commands()).toEqual(["ffprobe"]);
  });

  it.each([["N/A"], [undefined]])(
    "reads the file to the end when the header has no duration (%s)",
    async (duration) => {
      outputs.ffprobe = probeOutput(duration);
      outputs.ffmpeg = PROGRESS;

      const info = await probe("source", { readToEnd: true });

      expect(info.durationSeconds).toBe(6.04);
      expect(commands()).toEqual(["ffprobe", "ffmpeg"]);
      const args = vi.mocked(spawn).mock.calls[1][1];
      expect(args).toEqual(expect.arrayContaining(["-c", "copy", "-f", "null", "-progress"]));
      expect(args).toContain("source");
    },
  );

  it("leaves the duration unknown when asked not to read the file", async () => {
    outputs.ffprobe = probeOutput("N/A");

    const info = await probe("https://r2.test/source");

    expect(info.durationSeconds).toBe(0);
    expect(commands()).toEqual(["ffprobe"]);
  });
});
