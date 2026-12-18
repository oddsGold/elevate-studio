import { afterEach, describe, expect, it, vi } from "vitest";
import type { MediaInfo } from "./ffmpeg.ts";
import { runJobs, type JobTools } from "./jobs.ts";
import type { Claim, ClaimedJob, JobResult } from "./platform.ts";

const SOURCE = "https://r2.test/source?sig=1";
const upload = (name: string) => ({ url: `https://r2.test/${name}`, contentType: "video/mp4" });
const PROXY_UPLOADS = {
  high: upload("high"),
  medium: upload("medium"),
  low: upload("low"),
  audio: { url: "https://r2.test/audio", contentType: "audio/mp4" },
};

const SHORT: MediaInfo = {
  durationSeconds: 55,
  hasVideo: true,
  hasAudio: true,
  width: 1920,
  height: 1080,
  rotation: -90,
};

function setup(
  jobs: ClaimedJob[],
  options: { remote?: MediaInfo | Error; local?: MediaInfo } = {},
) {
  const completed: [string, JobResult][] = [];
  const claim: Claim = {
    asset: { id: "a1", kind: "VIDEO", sizeBytes: 1000 },
    source: SOURCE,
    jobs,
  };
  const tools = {
    platform: {
      claim: vi.fn(async () => claim),
      complete: vi.fn(async (id: string, result: JobResult) => {
        completed.push([id, result]);
      }),
      heartbeat: vi.fn(async () => undefined),
    },
    download: vi.fn(async () => undefined),
    probe: vi.fn(async (file: string): Promise<MediaInfo> => {
      const found = file === SOURCE ? options.remote : (options.local ?? options.remote);
      if (found instanceof Error) throw found;
      return found ?? SHORT;
    }),
    makeThumbnails: vi.fn(async () => ({
      strip: Buffer.from("strip"),
      poster: Buffer.from("poster"),
    })),
    makeWaveform: vi.fn(async () => Buffer.from("pek")),
    makeProxyLevels: vi.fn(async () => ({
      levels: { high: "/w/high.mp4", medium: "/w/medium.mp4", low: "/w/low.mp4" },
      audio: "/w/audio.m4a" as string | undefined,
    })),
    makeRangeProxyLevels: vi.fn<JobTools["makeRangeProxyLevels"]>(async () => ({
      high: "/w/range-high.mp4",
      medium: "/w/range-medium.mp4",
      low: "/w/range-low.mp4",
    })),
    makeAudioProxy: vi.fn<JobTools["makeAudioProxy"]>(async () => "/w/audio.m4a"),
    upload: vi.fn<JobTools["upload"]>(async () => undefined),
    uploadFile: vi.fn<JobTools["uploadFile"]>(async () => 1),
  } satisfies JobTools;
  return { tools, completed };
}

const proxyJob = (full = false): ClaimedJob => ({
  id: "p1",
  type: "PROXY",
  full,
  uploads: PROXY_UPLOADS,
});

const rangeJob = (startMs: number, endMs: number, audio = false): ClaimedJob => ({
  id: "r1",
  type: "PROXY_RANGE",
  startMs,
  endMs,
  uploads: {
    high: upload("range-high"),
    medium: upload("range-medium"),
    low: upload("range-low"),
    ...(audio ? { audio: PROXY_UPLOADS.audio } : {}),
  },
});

const LONG_4K: MediaInfo = {
  durationSeconds: 4 * 3600,
  hasVideo: true,
  hasAudio: true,
  width: 3840,
  height: 2160,
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("runJobs", () => {
  it("makes thumbnails and the waveform from one download", async () => {
    const { tools, completed } = setup([
      { id: "t1", type: "THUMBNAIL", upload: upload("thumb") },
      { id: "w1", type: "WAVEFORM", upload: upload("wave") },
    ]);

    const report = await runJobs(["t1", "w1"], tools);

    expect(tools.download).toHaveBeenCalledTimes(1);
    expect(tools.probe).toHaveBeenCalledTimes(1);
    expect(tools.probe).toHaveBeenCalledWith(expect.any(String), { readToEnd: true });
    expect(tools.upload.mock.calls.map((call) => call[0])).toEqual([
      "https://r2.test/thumb",
      "https://r2.test/wave",
    ]);
    expect(completed).toEqual([
      ["t1", { status: "succeeded" }],
      ["w1", { status: "succeeded" }],
    ]);
    expect(report.results).toEqual({ THUMBNAIL: "succeeded", WAVEFORM: "succeeded" });
  });

  it("uploads the poster next to the strip when the platform asks for it", async () => {
    const { tools, completed } = setup([
      { id: "t1", type: "THUMBNAIL", upload: upload("thumb"), poster: upload("poster") },
    ]);

    await runJobs(["t1"], tools);

    expect(tools.upload.mock.calls.map(([url, , body]) => [url, String(body)])).toEqual([
      ["https://r2.test/thumb", "strip"],
      ["https://r2.test/poster", "poster"],
    ]);
    expect(completed).toEqual([["t1", { status: "succeeded" }]]);
  });

  it("uploads every proxy level and the audio copy, then reports the media", async () => {
    const { tools, completed } = setup([proxyJob()]);

    await runJobs(["p1"], tools);

    expect(tools.uploadFile.mock.calls).toEqual([
      ["https://r2.test/high", "video/mp4", "/w/high.mp4"],
      ["https://r2.test/medium", "video/mp4", "/w/medium.mp4"],
      ["https://r2.test/low", "video/mp4", "/w/low.mp4"],
      ["https://r2.test/audio", "audio/mp4", "/w/audio.m4a"],
    ]);
    expect(completed).toEqual([
      [
        "p1",
        {
          status: "succeeded",
          media: { durationMs: 55000, width: 1080, height: 1920 },
          outputs: ["high", "medium", "low", "audio"],
        },
      ],
    ]);
  });

  it("reports only the levels that were made", async () => {
    const { tools, completed } = setup([proxyJob()]);
    tools.makeProxyLevels.mockResolvedValueOnce({
      levels: { medium: "/w/medium.mp4", low: "/w/low.mp4" } as never,
      audio: undefined,
    });

    await runJobs(["p1"], tools);

    expect(tools.uploadFile.mock.calls.map((call) => call[0])).toEqual([
      "https://r2.test/medium",
      "https://r2.test/low",
    ]);
    expect(completed[0][1]).toMatchObject({ status: "succeeded", outputs: ["medium", "low"] });
  });

  it("defers a long file without downloading it", async () => {
    const long: MediaInfo = {
      durationSeconds: 16 * 60,
      hasVideo: true,
      hasAudio: false,
      width: 3840,
      height: 2160,
    };
    const { tools, completed } = setup([proxyJob()], { remote: long });

    await runJobs(["p1"], tools);

    expect(tools.probe).toHaveBeenCalledWith(SOURCE);
    expect(tools.download).not.toHaveBeenCalled();
    expect(tools.makeProxyLevels).not.toHaveBeenCalled();
    expect(completed).toEqual([
      [
        "p1",
        {
          status: "deferred",
          reason: "LONG_FILE",
          media: { durationMs: 960000, width: 3840, height: 2160 },
        },
      ],
    ]);
  });

  it("still makes thumbnails of a long file whose proxies are deferred", async () => {
    const long: MediaInfo = {
      durationSeconds: 31 * 60,
      hasVideo: true,
      hasAudio: true,
      width: 1920,
      height: 1080,
    };
    const { tools, completed } = setup(
      [{ id: "t1", type: "THUMBNAIL", upload: upload("thumb") }, proxyJob()],
      { remote: long },
    );

    await runJobs(["t1", "p1"], tools);

    expect(tools.download).toHaveBeenCalledTimes(1);
    expect(tools.makeProxyLevels).not.toHaveBeenCalled();
    expect(completed.map(([id, result]) => [id, result.status])).toEqual([
      ["p1", "deferred"],
      ["t1", "succeeded"],
    ]);
  });

  it("makes full proxies of a long file when they were asked for", async () => {
    const long: MediaInfo = {
      durationSeconds: 3600,
      hasVideo: true,
      hasAudio: true,
      width: 1920,
      height: 1080,
    };
    const { tools, completed } = setup([proxyJob(true)], { remote: long });

    await runJobs(["p1"], tools);

    expect(tools.probe).not.toHaveBeenCalledWith(SOURCE);
    expect(tools.makeProxyLevels).toHaveBeenCalledTimes(1);
    expect(completed[0][1].status).toBe("succeeded");
  });

  it("downloads a file whose link has no duration instead of deferring it", async () => {
    const unknown: MediaInfo = { durationSeconds: 0, hasVideo: true, hasAudio: true };
    const { tools, completed } = setup([proxyJob()], { remote: unknown, local: SHORT });

    await runJobs(["p1"], tools);

    expect(tools.probe).toHaveBeenCalledWith(SOURCE);
    expect(tools.download).toHaveBeenCalledTimes(1);
    expect(tools.makeProxyLevels).toHaveBeenCalledTimes(1);
    expect(completed[0][1].status).toBe("succeeded");
  });

  it("falls back to the download when the link can't be probed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { tools, completed } = setup([proxyJob()], {
      remote: new Error("no range"),
      local: SHORT,
    });

    await runJobs(["p1"], tools);

    expect(tools.download).toHaveBeenCalledTimes(1);
    expect(completed[0][1].status).toBe("succeeded");
  });

  it("fails the proxy of a file without video", async () => {
    const audioOnly: MediaInfo = { durationSeconds: 10, hasVideo: false, hasAudio: true };
    const { tools, completed } = setup([proxyJob()], { remote: audioOnly });

    await runJobs(["p1"], tools);

    expect(completed).toEqual([["p1", { status: "failed", error: "File has no video track" }]]);
  });

  it("fails every job when the original can't be downloaded", async () => {
    const { tools, completed } = setup([
      { id: "t1", type: "THUMBNAIL", upload: upload("thumb") },
      proxyJob(),
    ]);
    tools.download.mockRejectedValueOnce(new Error("Original could not be downloaded: 403"));

    const report = await runJobs(["t1", "p1"], tools);

    expect(completed).toEqual([
      ["t1", { status: "failed", error: "Original could not be downloaded: 403" }],
      ["p1", { status: "failed", error: "Original could not be downloaded: 403" }],
    ]);
    expect(report.error).toBe("Original could not be downloaded: 403");
  });

  it("reports a failed upload as a failed job", async () => {
    const { tools, completed } = setup([proxyJob()]);
    tools.uploadFile.mockRejectedValueOnce(new Error("Result could not be uploaded: 500"));

    await runJobs(["p1"], tools);

    expect(completed).toEqual([
      ["p1", { status: "failed", error: "Result could not be uploaded: 500" }],
    ]);
  });

  it("sends a heartbeat for the claimed jobs while they run", async () => {
    vi.useFakeTimers();
    const { tools } = setup([proxyJob()]);
    let finish!: () => void;
    tools.makeProxyLevels.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ levels: { low: "/w/low.mp4" } as never, audio: undefined });
        }),
    );

    const running = runJobs(["p1", "gone"], { ...tools, heartbeatIntervalMs: 1000 });
    await vi.waitFor(() => expect(tools.makeProxyLevels).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(2500);
    finish();
    await running;
    await vi.advanceTimersByTimeAsync(5000);

    expect(tools.platform.heartbeat).toHaveBeenCalledTimes(2);
    expect(tools.platform.heartbeat).toHaveBeenCalledWith(["p1"]);
  });

  it("makes the proxies of a range from the link without downloading the file", async () => {
    const { tools, completed } = setup([rangeJob(6_235_000, 6_425_000)], { remote: LONG_4K });

    const report = await runJobs(["r1"], tools);

    expect(tools.download).not.toHaveBeenCalled();
    expect(tools.makeRangeProxyLevels).toHaveBeenCalledWith(
      SOURCE,
      LONG_4K,
      expect.any(String),
      { startMs: 6_235_000, endMs: 6_425_000 },
      "range-r1",
    );
    expect(tools.makeAudioProxy).not.toHaveBeenCalled();
    expect(tools.uploadFile.mock.calls).toEqual([
      ["https://r2.test/range-high", "video/mp4", "/w/range-high.mp4"],
      ["https://r2.test/range-medium", "video/mp4", "/w/range-medium.mp4"],
      ["https://r2.test/range-low", "video/mp4", "/w/range-low.mp4"],
    ]);
    expect(completed).toEqual([
      [
        "r1",
        {
          status: "succeeded",
          media: { durationMs: 14_400_000, width: 3840, height: 2160 },
          outputs: ["high", "medium", "low"],
        },
      ],
    ]);
    expect(report.results).toEqual({ PROXY_RANGE: "succeeded" });
  });

  it("also makes the audio copy of the whole file when it is asked for", async () => {
    const { tools, completed } = setup([rangeJob(0, 60_000, true)], { remote: LONG_4K });

    await runJobs(["r1"], tools);

    expect(tools.makeAudioProxy).toHaveBeenCalledWith(SOURCE, LONG_4K, expect.any(String));
    expect(tools.uploadFile.mock.calls.at(-1)).toEqual([
      "https://r2.test/audio",
      "audio/mp4",
      "/w/audio.m4a",
    ]);
    expect(completed[0][1]).toMatchObject({ outputs: ["high", "medium", "low", "audio"] });
  });

  it("skips the audio copy of a file without sound", async () => {
    const silent = { ...LONG_4K, hasAudio: false };
    const { tools, completed } = setup([rangeJob(0, 60_000, true)], { remote: silent });

    await runJobs(["r1"], tools);

    expect(tools.makeAudioProxy).not.toHaveBeenCalled();
    expect(completed[0][1]).toMatchObject({ outputs: ["high", "medium", "low"] });
  });

  it("cuts a range that runs past the end of the file", async () => {
    const { tools } = setup([rangeJob(50_000, 70_000)], { remote: SHORT });

    await runJobs(["r1"], tools);

    expect(tools.makeRangeProxyLevels.mock.calls[0][3]).toEqual({ startMs: 50_000, endMs: 55_000 });
  });

  it("fails a range outside the file", async () => {
    const { tools, completed } = setup([rangeJob(60_000, 90_000)], { remote: SHORT });

    await runJobs(["r1"], tools);

    expect(tools.makeRangeProxyLevels).not.toHaveBeenCalled();
    expect(completed).toEqual([["r1", { status: "failed", error: "Range is outside the file" }]]);
  });

  it("fails a range when the link can't be probed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { tools, completed } = setup([rangeJob(0, 10_000)], { remote: new Error("403") });

    await runJobs(["r1"], tools);

    expect(tools.download).not.toHaveBeenCalled();
    expect(completed).toEqual([["r1", { status: "failed", error: "403" }]]);
  });

  it("makes a range from the link and thumbnails from one download", async () => {
    const { tools, completed } = setup(
      [{ id: "t1", type: "THUMBNAIL", upload: upload("thumb") }, rangeJob(0, 10_000)],
      { remote: SHORT },
    );

    await runJobs(["t1", "r1"], tools);

    expect(tools.download).toHaveBeenCalledTimes(1);
    expect(tools.makeRangeProxyLevels.mock.calls[0][0]).toBe(SOURCE);
    expect(completed.map(([id, result]) => [id, result.status])).toEqual([
      ["r1", "succeeded"],
      ["t1", "succeeded"],
    ]);
  });

  it("does nothing when there is nothing to claim", async () => {
    const { tools } = setup([]);

    const report = await runJobs(["t1"], tools);

    expect(tools.download).not.toHaveBeenCalled();
    expect(tools.platform.heartbeat).not.toHaveBeenCalled();
    expect(report).toMatchObject({ assetId: "a1", results: {} });
  });
});
