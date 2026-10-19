import { writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  benchConfig,
  benchReporter,
  benchRun,
  parseChildCpuMs,
  runBench,
  type BenchConfig,
  type BenchResult,
  type BenchTools,
} from "./bench.ts";
import { SIGNATURE_HEADER, signRequest, TIMESTAMP_HEADER } from "./platform.ts";

const SECRET = "s".repeat(32);

const ENV = {
  BENCH_ID: "b1",
  BENCH_MACHINE: "standard-2",
  BENCH_FILE: "phone",
  BENCH_SOURCE_URL: "https://r2.test/phone",
  BENCH_METHODS: "full,keyframe",
  BENCH_ROUNDS: "2",
  BENCH_OUTPUT_URLS: '{"keyframe":"https://r2.test/strip-keyframe"}',
  BENCH_RESULTS_URL: "https://worker.test/bench/results",
  PROCESSING_HMAC_SECRET: SECRET,
};

let close: (() => void) | undefined;

afterEach(() => close?.());

describe("benchConfig", () => {
  it("stays off for real jobs", () => {
    expect(benchConfig({ JOB_IDS: "j1" })).toBeNull();
  });

  it("reads the bench plan from the environment", () => {
    expect(benchConfig(ENV)).toEqual({
      id: "b1",
      machine: "standard-2",
      file: "phone",
      sourceUrl: "https://r2.test/phone",
      methods: ["full", "keyframe"],
      rounds: 2,
      outputUrls: { keyframe: "https://r2.test/strip-keyframe" },
      resultsUrl: "https://worker.test/bench/results",
      secret: SECRET,
    });
  });

  it("refuses unknown methods and too many rounds", () => {
    expect(() => benchConfig({ ...ENV, BENCH_METHODS: "full,fast" })).toThrow("methods");
    expect(() => benchConfig({ ...ENV, BENCH_ROUNDS: "9" })).toThrow("rounds");
    expect(() => benchConfig({ ...ENV, BENCH_SOURCE_URL: "" })).toThrow("BENCH_SOURCE_URL");
  });
});

function fakeTools(failMethod?: string) {
  const reports: BenchResult[] = [];
  const uploads: string[] = [];
  let cpu = 0;
  const tools: BenchTools = {
    download: vi.fn(async (_url: string, file: string) => writeFile(file, "12345")),
    probe: vi.fn(async () => ({
      durationSeconds: 55,
      hasVideo: true,
      hasAudio: true,
      width: 1920,
      height: 1080,
    })),
    makeThumbnails: vi.fn(async (_source, _info, _workDir, method) => {
      if (method === failMethod) throw new Error("ffmpeg exited with 1");
      return Buffer.from("jpeg");
    }),
    makeWaveform: vi.fn(async () => Buffer.from("peaks")),
    makeProxy: vi.fn(async (_source, _info, workDir: string) => {
      const file = join(workDir, "proxy.mp4");
      await writeFile(file, "proxy");
      return file;
    }),
    makeAudioProxy: vi.fn(async (_source, _info, workDir: string) => {
      const file = join(workDir, "audio.m4a");
      await writeFile(file, "aac");
      return file;
    }),
    makeProxyLevel: vi.fn(async (_source, _info, workDir: string, level) => {
      const file = join(workDir, `proxy-${level.name}.mp4`);
      await writeFile(file, level.name);
      cpu += 1000;
      return file;
    }),
    makeProxyLevels: vi.fn(async (_source, _info, workDir: string) => {
      const levels = { high: "", medium: "", low: "" };
      for (const name of ["high", "medium", "low"] as const) {
        levels[name] = join(workDir, `proxy-${name}.mp4`);
        await writeFile(levels[name], name);
      }
      const audio = join(workDir, "audio.m4a");
      await writeFile(audio, "aac");
      cpu += 2500;
      return { levels, audio };
    }),
    childCpuMs: vi.fn(async () => cpu),
    upload: vi.fn(async (url: string) => {
      uploads.push(url);
    }),
    uploadFile: vi.fn(async (url: string) => {
      uploads.push(url);
      return 0;
    }),
    report: vi.fn(async (result: BenchResult) => {
      reports.push(result);
    }),
  };
  return { tools, reports, uploads };
}

describe("benchRun", () => {
  const RUN = {
    id: "b1",
    machine: "runpod-8v",
    file: "phone",
    sourceUrl: "https://r2.test/phone",
    methods: ["proxy3"],
    rounds: 3,
    outputUrls: { "proxy3-high": "https://r2.test/h.mp4" },
  };

  it("takes a plan sent as JSON and leaves out anything else", () => {
    expect(benchRun({ ...RUN, submittedAt: 1, resultsUrl: "https://r2.test/r.json" })).toEqual(RUN);
    expect(benchRun({ ...RUN, outputUrls: undefined }).outputUrls).toEqual({});
  });

  it.each([
    ["no plan", null],
    ["no machine", { ...RUN, machine: "" }],
    ["an unknown method", { ...RUN, methods: ["proxy3", "fast"] }],
    ["no methods", { ...RUN, methods: [] }],
    ["rounds as text", { ...RUN, rounds: "3" }],
    ["too many rounds", { ...RUN, rounds: 6 }],
    ["an output URL that is not text", { ...RUN, outputUrls: { "proxy3-high": 1 } }],
  ])("refuses %s", (_name, input) => {
    expect(() => benchRun(input)).toThrow();
  });
});

describe("runBench", () => {
  it("runs every method each round, times each step and keeps the first strip", async () => {
    const { tools, reports, uploads } = fakeTools();
    vi.spyOn(console, "log").mockImplementation(() => undefined);

    await runBench(benchConfig(ENV) as BenchConfig, tools);

    expect(reports.map((r) => [r.method, r.round])).toEqual([
      ["full", 1],
      ["keyframe", 1],
      ["full", 2],
      ["keyframe", 2],
    ]);
    expect(reports[0]).toMatchObject({
      benchId: "b1",
      machine: "standard-2",
      file: "phone",
      sizeBytes: 5,
      durationSeconds: 55,
      hasAudio: true,
      stripBytes: 4,
    });
    expect(Object.keys(reports[0].timings)).toEqual([
      "download",
      "probe",
      "thumbnails",
      "waveform",
    ]);
    expect(tools.download).toHaveBeenCalledTimes(4);
    expect(uploads).toEqual(["https://r2.test/strip-keyframe"]);
  });

  it("makes and uploads the proxy and the audio copy every round for the proxy method", async () => {
    const { tools, reports, uploads } = fakeTools();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const env = {
      ...ENV,
      BENCH_METHODS: "proxy",
      BENCH_OUTPUT_URLS: '{"proxy":"https://r2.test/p.mp4","audio":"https://r2.test/a.m4a"}',
    };

    await runBench(benchConfig(env) as BenchConfig, tools);

    expect(reports).toHaveLength(2);
    expect(reports[0]).toMatchObject({
      method: "proxy",
      width: 1920,
      height: 1080,
      proxyNeeded: false,
      proxyBytes: 5,
      audioBytes: 3,
    });
    expect(Object.keys(reports[0].timings)).toEqual([
      "download",
      "probe",
      "proxy",
      "upload proxy",
      "audio",
      "upload audio",
    ]);
    expect(tools.makeThumbnails).not.toHaveBeenCalled();
    expect(uploads).toEqual([
      "https://r2.test/p.mp4",
      "https://r2.test/a.m4a",
      "https://r2.test/p.mp4",
      "https://r2.test/a.m4a",
    ]);
  });

  it("makes the three levels in one ffmpeg run and keeps their sizes and dimensions", async () => {
    const { tools, reports, uploads } = fakeTools();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const env = {
      ...ENV,
      BENCH_METHODS: "proxy3",
      BENCH_ROUNDS: "1",
      BENCH_OUTPUT_URLS: JSON.stringify({
        "proxy3-high": "https://r2.test/h.mp4",
        "proxy3-low": "https://r2.test/l.mp4",
        "proxy3-audio": "https://r2.test/a.m4a",
      }),
    };

    await runBench(benchConfig(env) as BenchConfig, tools);

    expect(reports[0]).toMatchObject({
      method: "proxy3",
      proxyNeeded: false,
      proxies: {
        high: { bytes: 4, width: 1920, height: 1080 },
        medium: { bytes: 6 },
        low: { bytes: 3 },
      },
      audioBytes: 3,
      cpu: { proxies: 2500 },
    });
    expect(Object.keys(reports[0].timings)).toEqual([
      "download",
      "probe",
      "proxies",
      "upload high",
      "upload low",
      "upload audio",
    ]);
    expect(tools.makeProxyLevel).not.toHaveBeenCalled();
    expect(tools.makeAudioProxy).not.toHaveBeenCalled();
    expect(uploads).toEqual([
      "https://r2.test/h.mp4",
      "https://r2.test/l.mp4",
      "https://r2.test/a.m4a",
    ]);
  });

  it("makes the three levels one ffmpeg run at a time with their own timings", async () => {
    const { tools, reports } = fakeTools();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const env = { ...ENV, BENCH_METHODS: "proxy3-separate", BENCH_ROUNDS: "1" };
    delete (env as Partial<typeof env>).BENCH_OUTPUT_URLS;

    await runBench(benchConfig(env) as BenchConfig, tools);

    expect(Object.keys(reports[0].timings)).toEqual([
      "download",
      "probe",
      "proxy high",
      "proxy medium",
      "proxy low",
      "audio",
    ]);
    expect(reports[0].audioBytes).toBe(3);
    expect(reports[0].cpu).toEqual({
      "proxy high": 1000,
      "proxy medium": 1000,
      "proxy low": 1000,
    });
    expect(Object.keys(reports[0].proxies ?? {})).toEqual(["high", "medium", "low"]);
    expect(tools.makeProxyLevels).not.toHaveBeenCalled();
  });

  it("skips the levels a smaller source already fits under", async () => {
    const { tools, reports } = fakeTools();
    vi.mocked(tools.probe).mockResolvedValue({
      durationSeconds: 55,
      hasVideo: true,
      hasAudio: false,
      width: 1280,
      height: 720,
    });
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const env = { ...ENV, BENCH_METHODS: "proxy3-separate", BENCH_ROUNDS: "1" };

    await runBench(benchConfig(env) as BenchConfig, tools);

    expect(Object.keys(reports[0].timings)).toEqual([
      "download",
      "probe",
      "proxy medium",
      "proxy low",
    ]);
    expect(Object.keys(reports[0].proxies ?? {})).toEqual(["medium", "low"]);
    expect(reports[0].audioBytes).toBeUndefined();
    expect(tools.makeAudioProxy).not.toHaveBeenCalled();
  });

  it("records a failed step and goes on with the next run", async () => {
    const { tools, reports } = fakeTools("keyframe");
    vi.spyOn(console, "log").mockImplementation(() => undefined);

    await runBench(benchConfig({ ...ENV, BENCH_ROUNDS: "1" }) as BenchConfig, tools);

    expect(reports.map((r) => r.error)).toEqual([undefined, "ffmpeg exited with 1"]);
    expect(reports[1].timings.thumbnails).toBeTypeOf("number");
    expect(reports[1].timings.waveform).toBeUndefined();
  });
});

describe("parseChildCpuMs", () => {
  it("adds the CPU time of finished child processes", () => {
    const stat = "42 (node (x)) S 1 42 42 0 -1 4194560 100 0 0 0 7 3 1250 50 20 0 11 0 5";
    expect(parseChildCpuMs(stat)).toBe(13000);
  });

  it("gives nothing for an unreadable line", () => {
    expect(parseChildCpuMs("garbage")).toBeUndefined();
  });
});

describe("benchReporter", () => {
  async function serve(statuses: number[]) {
    const seen: { headers: IncomingMessage["headers"]; body: string }[] = [];
    const server = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      seen.push({ headers: req.headers, body });
      res.statusCode = statuses[seen.length - 1] ?? 200;
      res.end("{}");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    close = () => server.close();
    const { port } = server.address() as AddressInfo;
    return { url: `http://127.0.0.1:${port}/bench/results`, seen };
  }

  const result = { benchId: "b1", method: "full", round: 1, timings: {} } as unknown as BenchResult;

  it("signs each result and retries when the worker stumbles", async () => {
    const { url, seen } = await serve([503]);
    await benchReporter(url, SECRET, 1)(result);

    expect(seen).toHaveLength(2);
    const { headers, body } = seen[1];
    expect(JSON.parse(body)).toEqual(result);
    expect(headers[SIGNATURE_HEADER]).toBe(
      signRequest(SECRET, headers[TIMESTAMP_HEADER] as string, body),
    );
  });

  it("gives up at once when the worker refuses the result", async () => {
    const { url, seen } = await serve([401]);
    await expect(benchReporter(url, SECRET, 1)(result)).rejects.toThrow("refused: 401");
    expect(seen).toHaveLength(1);
  });
});
