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
    makeThumbnails: vi.fn(async () => Buffer.from("jpg")),
    makeWaveform: vi.fn(async () => Buffer.from("pek")),
    makeProxyLevels: vi.fn(async () => ({
      levels: { high: "/w/high.mp4", medium: "/w/medium.mp4", low: "/w/low.mp4" },
      audio: "/w/audio.m4a" as string | undefined,
    })),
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

  it("does nothing when there is nothing to claim", async () => {
    const { tools } = setup([]);

    const report = await runJobs(["t1"], tools);

    expect(tools.download).not.toHaveBeenCalled();
    expect(tools.platform.heartbeat).not.toHaveBeenCalled();
    expect(report).toMatchObject({ assetId: "a1", results: {} });
  });
});
